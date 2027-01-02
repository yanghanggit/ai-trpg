import type { Database } from "../db/pool";
import { actionAllowedInPhase } from "../game/actions/catalog";
import { applyDeathPlan } from "../game/actions/death/apply";
import { writeCondition } from "../game/agents/corpse/condition";
import { type DeathPlanBehavior, runDeathPlan } from "../game/agents/death-plan/turn";
import { describeError, GameError } from "../game/errors";
import type { CorpseTaskState } from "../game/kernel/corpse-task";
import type { DeathSettlement } from "../game/kernel/death";
import type { DeathPlan } from "../game/kernel/plan/death";
import { loadActorById } from "../game/persistence/actors";
import { markCorpseTaskDropped, markCorpseTaskFinished } from "../game/persistence/corpse-tasks";
import { bumpGameVersion, lockGameRow } from "../game/persistence/games";
import { JobCanceledError } from "../jobs/errors";
import type { ChatCompletionService } from "../llm/protocol";
import type { Logger } from "../logging";
import { type TraceContext, traceEvent } from "../var-files/trace";
import { refreshCorpseAppearance } from "./appearance";
import { type DeclaredDeath, recordDeathSettlement } from "./death-report";

export type CorpseTaskOptions = {
  logger?: Logger;
  trace?: TraceContext;
  /** 死亡计划；不给用 `runDeathPlan`，`null` 关掉掉落步骤。 */
  drop?: DeathPlanBehavior | null;
  /** 段与段之间的取消检查：被撤了就抛。推理层会把异常记成失败，所以取消只在这里生效。 */
  checkCancel?: () => void;
};

/** 三段失败的统一写法；没有失败时返回 null。 */
export function corpseFailureText(failures: DeathSettlement): string | null {
  const reasons = [
    failures.conditionFailure,
    failures.corpseAppearanceFailure,
    failures.dropFailure,
  ].filter((reason): reason is string => reason !== undefined);
  return reasons.length === 0 ? null : reasons.join("；");
}

/** 同步跑完一批刚宣布的收尾，并把产物写进报告；没宣布成功的跳过。 */
export async function settleDeclaredDeaths(
  db: Database,
  gameId: string,
  deaths: readonly DeclaredDeath[],
  service: ChatCompletionService,
  options: CorpseTaskOptions = {},
): Promise<void> {
  for (const { report, task } of deaths) {
    if (!report.declaration.declared || task === undefined) {
      continue;
    }
    const settlement = await settleCorpsePhases(db, gameId, task, service, options);
    await markCorpseTaskFinished(db, task.id, { error: corpseFailureText(settlement) });
    recordDeathSettlement(report, settlement);
  }
}

/** 收尾三段：情景条件、尸体外观、死亡计划。失败只留原因，不抛也不回滚，也不结束任务行。 */
export async function settleCorpsePhases(
  db: Database,
  gameId: string,
  task: CorpseTaskState,
  service: ChatCompletionService,
  options: CorpseTaskOptions = {},
): Promise<DeathSettlement> {
  const actorName = task.actorName;
  const cause = task.cause;
  const settlement: DeathSettlement = { dropped: [] };
  const checkCancel = options.checkCancel ?? (() => undefined);

  checkCancel();
  let condition: string | null = null;
  try {
    const written = await writeCondition(db, gameId, actorName, cause, service, options);
    condition = written.text;
    if (!written.ok) {
      settlement.conditionFailure = written.reason ?? "未生成情景条件";
    }
  } catch (error) {
    if (isCanceled(error)) {
      throw error;
    }
    settlement.conditionFailure = describeError(error);
  }
  if (settlement.conditionFailure !== undefined) {
    options.logger?.warn(`情景条件失败: ${actorName}（${settlement.conditionFailure}）`);
  }
  await reportPhase(options.trace, "condition", actorName, settlement.conditionFailure);

  checkCancel();
  try {
    const appearance = await refreshCorpseAppearance(db, gameId, actorName, condition, {
      service,
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.trace ? { trace: options.trace } : {}),
    });
    if (!appearance.ok) {
      settlement.corpseAppearanceFailure = appearance.reason ?? "未生成尸体外观";
    }
  } catch (error) {
    if (isCanceled(error)) {
      throw error;
    }
    settlement.corpseAppearanceFailure = describeError(error);
  }
  if (settlement.corpseAppearanceFailure !== undefined) {
    options.logger?.warn(`尸体外观失败: ${actorName}（${settlement.corpseAppearanceFailure}）`);
  }
  await reportPhase(options.trace, "appearance", actorName, settlement.corpseAppearanceFailure);

  checkCancel();
  const deathPlan = options.drop === undefined ? runDeathPlan : options.drop;
  // `droppedAt` 已写：这一步做过了，补跑不再重写掉落道具。
  if (deathPlan === null || task.droppedAt !== null) {
    return settlement;
  }
  try {
    const actor = await loadActorById(db, task.actorId);
    // 未声明死亡动作：跳过死亡计划，不算失败。
    if (!actor || !actionAllowedInPhase(actor.actions, "drop_materials", "death")) {
      return settlement;
    }
    const outcome = await deathPlan(db, gameId, actorName, service, options);
    checkCancel();
    if (!outcome.ok) {
      const failure = outcome.reason ?? "未生成死亡计划";
      settlement.dropFailure = failure;
      options.logger?.warn(`死亡计划失败: ${actorName}（${failure}）`);
      await reportPhase(options.trace, "drop", actorName, failure);
      return settlement;
    }
    const written = await writeDrops(db, gameId, task, outcome.plan, options.trace);
    if (written === null) {
      // 别人已经写过：这一次什么都不做，也不算失败。
      await reportPhase(options.trace, "drop", actorName, undefined, { items: [] });
      return settlement;
    }
    settlement.dropped = written;
    await reportPhase(options.trace, "drop", actorName, undefined, { items: written });
  } catch (error) {
    if (isCanceled(error)) {
      throw error;
    }
    settlement.dropFailure = describeError(error);
    options.logger?.warn(`死亡计划失败: ${actorName}（${settlement.dropFailure}）`, error);
    await reportPhase(options.trace, "drop", actorName, settlement.dropFailure);
  }
  return settlement;
}

/**
 * 取消不是阶段失败：抛给作业层落成 `canceled`。
 */
function isCanceled(error: unknown): boolean {
  return error instanceof JobCanceledError;
}

/**
 * 写死亡计划：材料写进尸体掉落道具，与版本号、`dropped_at` 在同一个事务里。
 *
 * 返回写进去的材料名；标记被抢走时返回 null，什么都不写。
 */
async function writeDrops(
  db: Database,
  gameId: string,
  task: CorpseTaskState,
  plan: DeathPlan,
  trace: TraceContext | undefined,
): Promise<string[] | null> {
  const now = new Date();
  return db.transaction(async (tx) => {
    // 推理期间游戏可能已经结束，落账前再确认一次。
    const game = await lockGameRow(tx, gameId);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${gameId}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能掉落材料: ${game.status}`);
    }
    if (!(await markCorpseTaskDropped(tx, task.id, now))) {
      return null;
    }
    const written = await applyDeathPlan(tx, {
      gameId,
      actorId: task.actorId,
      plan,
      trace,
    });
    await bumpGameVersion(tx, gameId, now);
    return written;
  });
}

/** 子阶段结果进轨迹：`ok` 只代表确实落了账。 */
async function reportPhase(
  trace: TraceContext | undefined,
  name: string,
  actorName: string,
  failure: string | undefined,
  detail?: Record<string, unknown>,
): Promise<void> {
  await traceEvent(trace, {
    event: "phase",
    name,
    status: failure === undefined ? "ok" : "failed",
    actorName,
    ...(failure === undefined ? {} : { detail: { reason: failure } }),
    ...(failure === undefined && detail !== undefined ? { detail } : {}),
  });
}
