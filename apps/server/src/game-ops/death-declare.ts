import type { Database } from "../db/pool";
import { allActors } from "../game/actor-state/locate";
import { declareDeath } from "../game/deaths";
import { getGameStateSlice } from "../game/game-state";
import type { CorpseTaskState } from "../game/kernel/corpse-task";
import type { DeathDeclaration, DeathReport, DeathTrigger } from "../game/kernel/death";
import {
  type CorpseTaskDraft,
  corpseTaskState,
  ensureCorpseTask,
  failPendingCorpseTasks,
} from "../game/persistence/corpse-tasks";
import {
  listDeathsToSettle,
  type PendingDeath,
  reconcileRevivedActors,
} from "../game/persistence/death-declarations";
import { getGameMeta } from "../game/persistence/games";
import { readRound } from "../game/round/read";
import type { ChatCompletionService } from "../llm/protocol";
import type { Logger } from "../logging";
import { type TraceContext, traceEvent } from "../var-files/trace";
import { rebuildAppearance } from "./appearance";
import type { DeclaredDeath } from "./death-report";

/**
 * 死亡宣布：扫出 hp 归零且未宣布的死者，记下触发者与动作顺序（`openTasks` 决定是否
 * 开收尾任务行），再同步宣布（无 LLM）。它不是 actor 回合：不写 `turnsTaken`，不改 `roundComplete`。
 */

export type DeathDeclareTrigger = {
  actorId: string;
  actorName: string;
  /** 本回合被击杀的目标，带动作顺序与致死动作种类；没有直接击杀目标的死亡也可以为空。 */
  killed: readonly DeathTrigger[];
};

export type DeathDeclareOptions = {
  logger?: Logger;
  /** 所属回合的轨迹；子阶段结果写进该回合。 */
  trace?: TraceContext;
  /** 是否开收尾任务行（默认开）：开行等于承诺有人来推。 */
  openTasks?: boolean;
  /** 复活后按活人公式重算外观；不给只清条件与标记。 */
  inferenceService?: ChatCompletionService;
};

export type DeathDeclareResult = {
  deaths: DeclaredDeath[];
  /** 扫死者名单这一步没能跑起来（例如数据库错误）；行动本身仍然成功。 */
  deathScanError?: string;
};

/** 宣布的结果：只讲事实，收尾怎么推由调用方决定。 */
export type DeclaredDeaths = {
  deaths: DeathReport[];
  deathScanError?: string;
};

/**
 * 宣布这局所有该宣布的死者：扫名单、认领、广播。不跑收尾。
 *
 * `openTasks` 默认开（低层默认）；只宣布、后面没人收的调用方传 `false`。
 */
export async function declareDeaths(
  db: Database,
  gameRef: string,
  options: DeathDeclareOptions = {},
): Promise<DeclaredDeaths> {
  const game = await getGameMeta(db, gameRef);
  const declared = await declareDeathsAfterAction(db, game.id, null, options);
  return {
    deaths: declared.deaths.map((entry) => entry.report),
    ...(declared.deathScanError === undefined ? {} : { deathScanError: declared.deathScanError }),
  };
}

/**
 * 一次行动之后的死亡登记：带着触发者与被击杀的目标，用它们还原死因与动作顺序。
 * 维护补跑没有触发动作，`trigger` 传 null，这几项都记 null。
 */
export async function declareDeathsAfterAction(
  db: Database,
  gameId: string,
  trigger: DeathDeclareTrigger | null,
  options: DeathDeclareOptions = {},
): Promise<DeathDeclareResult> {
  let pending: PendingDeath[];
  let revived: string[];
  try {
    ({ pending, revived } = await db.transaction(async (tx) => {
      const revivedIds = await reconcileRevivedActors(tx, gameId);
      await failPendingCorpseTasks(tx, gameId, revivedIds);
      return { pending: await listDeathsToSettle(tx, gameId), revived: revivedIds };
    }));
  } catch (error) {
    const deathScanError = error instanceof Error ? error.message : String(error);
    options.logger?.warn("死亡名单读取失败，下次调用会重试", error);
    return { deaths: [], deathScanError };
  }
  if (revived.length > 0 && options.inferenceService !== undefined) {
    await rebuildRevivedAppearances(db, gameId, revived, options);
  }
  if (pending.length === 0) {
    return { deaths: [] };
  }

  // 触发它的行动轮在宣布之前读：之后世界版本/时刻可能变化，但任务属于当时那一轮。
  const round = trigger === null ? null : await readRound(db, gameId);
  const killed = trigger?.killed ?? [];
  const actionIndex = new Map(killed.map((item) => [item.actorId, item.actionIndex]));
  const causeByActor = new Map(killed.map((item) => [item.actorId, item.kind]));

  const deaths: DeclaredDeath[] = [];
  for (const actor of pending) {
    const cause = causeByActor.get(actor.id) ?? null;
    const draft: CorpseTaskDraft = {
      gameId,
      actorId: actor.id,
      actorName: actor.name,
      stageId: actor.stageId,
      triggerActorId: trigger?.actorId ?? null,
      triggerActorName: trigger?.actorName ?? null,
      triggerRoundId: round?.id ?? null,
      triggerActionIndex: actionIndex.get(actor.id) ?? null,
      cause,
    };
    const opened = await declareIntoTask(db, gameId, actor, draft, options);
    deaths.push({ report: opened.report, task: opened.task });
  }

  return { deaths };
}

/** 复活后按活人公式重推外观：失败只记日志，不回滚复活对账。 */
async function rebuildRevivedAppearances(
  db: Database,
  gameId: string,
  actorIds: readonly string[],
  options: DeathDeclareOptions,
): Promise<void> {
  const service = options.inferenceService;
  if (service === undefined) {
    return;
  }
  try {
    const state = await getGameStateSlice(db, gameId);
    const byId = new Map(allActors(state).map(({ actor }) => [actor.id, actor] as const));
    for (const actorId of actorIds) {
      const actor = byId.get(actorId);
      if (actor === undefined) {
        continue;
      }
      try {
        await rebuildAppearance(db, gameId, actor.name, {
          service,
          ...(options.logger === undefined ? {} : { logger: options.logger }),
        });
      } catch (error) {
        options.logger?.warn(`复活后外观重算失败: ${actor.name}`, error);
      }
    }
  } catch (error) {
    options.logger?.warn("复活后外观重算失败", error);
  }
}

/**
 * 登记一具尸体并宣布：`corpse_tasks` 落一行（待收尾），再宣布。
 * 行在宣布前落：宣布失败就留在 pending，下次扫描重新认领并复用它。
 */
async function declareIntoTask(
  db: Database,
  gameId: string,
  actor: PendingDeath,
  draft: CorpseTaskDraft,
  options: DeathDeclareOptions,
): Promise<{ task?: CorpseTaskState; report: DeathReport }> {
  const task = options.openTasks === false ? undefined : await ensureCorpseTask(db, draft);
  const declaration = await declareSafely(db, gameId, actor, options);
  return {
    ...(task === undefined ? {} : { task: corpseTaskState(task) }),
    report: { actorName: actor.name, declaration },
  };
}

async function declareSafely(
  db: Database,
  gameId: string,
  actor: PendingDeath,
  options: DeathDeclareOptions,
): Promise<DeathDeclaration> {
  try {
    // 输了认领：别人已经宣布，或死者刚复活。
    const outcome = await declareDeath(db, gameId, actor, {
      ...(options.trace ? { trace: options.trace } : {}),
    });
    if (outcome.worldNoticeFailure !== undefined) {
      options.logger?.warn(`玩家控制的角色死亡未能通知 world: ${actor.name}`);
      await traceEvent(options.trace, {
        event: "phase",
        name: "world-notice",
        status: "failed",
        actorName: actor.name,
        detail: { reason: outcome.worldNoticeFailure },
      });
    }
    if (!outcome.declared) {
      return { declared: false };
    }
    await traceEvent(options.trace, {
      event: "phase",
      name: "death",
      status: "ok",
      actorName: actor.name,
    });
    return { declared: true };
  } catch (error) {
    // 事务回滚会连认领一起回滚，所以失败仍然可以重试。
    const reason = error instanceof Error ? error.message : String(error);
    options.logger?.warn(`死亡宣布失败: ${actor.name}（${reason}），下次调用会重试`, error);
    await traceEvent(options.trace, {
      event: "phase",
      name: "death",
      status: "failed",
      actorName: actor.name,
      detail: { reason },
    });
    return { declared: false, failure: reason };
  }
}
