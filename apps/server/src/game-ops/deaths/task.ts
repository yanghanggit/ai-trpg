import type { Database } from "../../db/pool";
import { type TraceContext, traceEvent } from "../../debug/trace";
import {
  bumpGameVersion,
  type CorpseTaskState,
  type DropBehavior,
  type DropOptions,
  describeError,
  GameError,
  inferCorpseDrops,
  lockGameRow,
  markCorpseTaskDropped,
  markCorpseTaskFinished,
  settleCorpse,
} from "../../game";
import { addActorMaterials, type MaterialDrop } from "../../game/persistence/items";
import { JobCanceledError } from "../../jobs";
import type { ChatCompletionService } from "../../llm/protocol";
import type { Logger } from "../../logging";
import {
  applyCorpseSettlement,
  type CorpseSettlement,
  corpseFailureText,
  type DeclaredDeath,
} from "./report";

/** 收尾一具尸体的依赖：条件与尸体外观要推理，掉落可换实现或关掉。 */
export type CorpseTaskOptions = {
  service: ChatCompletionService;
  logger?: Logger;
  trace?: TraceContext;
  /** 掉落判定；不给用 `inferCorpseDrops`，`null` 关掉。 */
  drop?: DropBehavior | null;
  /** 段与段之间的取消检查：被撤了就抛。推理层会把异常记成失败，所以取消只在这里生效。 */
  checkCancel?: () => void;
};

/** 一次收尾的产物；`settlement` 不出现表示没有跑推理。 */
export type SettledCorpse = {
  settlement?: CorpseSettlement;
  /** 任务行的终态原因；没有跑或没有失败时为 null。 */
  error: string | null;
};

/** 推进一具待收尾的尸体的收尾：尸体（条件 + 外观）→ 掉落 → 结束任务行。 */
export async function settleCorpseTask(
  db: Database,
  gameId: string,
  task: CorpseTaskState,
  options: CorpseTaskOptions,
): Promise<SettledCorpse> {
  const settlement = await settleCorpsePhases(db, gameId, task, options);
  const error = corpseFailureText(settlement);
  await markCorpseTaskFinished(db, task.id, { error });
  return { settlement, error };
}

/** 同步跑完一批刚宣布的收尾，并把产物写进报告；没宣布成功的跳过。 */
export async function settleDeclaredDeaths(
  db: Database,
  gameId: string,
  deaths: readonly DeclaredDeath[],
  options: CorpseTaskOptions,
): Promise<void> {
  for (const { report, task } of deaths) {
    if (!report.declaration.declared || task === undefined) {
      continue;
    }
    const settled = await settleCorpseTask(db, gameId, task, options);
    if (settled.settlement !== undefined) {
      applyCorpseSettlement(report, settled.settlement);
    }
  }
}

/** 收尾三段：情景条件、尸体外观、掉落。失败只留原因，不抛也不回滚。 */
async function settleCorpsePhases(
  db: Database,
  gameId: string,
  task: CorpseTaskState,
  options: CorpseTaskOptions,
): Promise<CorpseSettlement> {
  const actorName = task.actorName;
  const cause = task.cause;
  const settlement: CorpseSettlement = { dropped: [] };
  const checkCancel = options.checkCancel ?? (() => undefined);
  const subPhase = {
    service: options.service,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  };

  checkCancel();
  try {
    const corpse = await settleCorpse(db, gameId, actorName, { ...subPhase, cause });
    if (corpse.conditionFailure !== undefined) {
      settlement.conditionFailure = corpse.conditionFailure;
      options.logger?.warn(`情景条件失败: ${actorName}（${corpse.conditionFailure}）`);
    }
    await reportPhase(options.trace, "condition", actorName, corpse.conditionFailure);
    if (corpse.corpseAppearanceFailure !== undefined) {
      settlement.corpseAppearanceFailure = corpse.corpseAppearanceFailure;
      options.logger?.warn(`尸体外观失败: ${actorName}（${corpse.corpseAppearanceFailure}）`);
    }
    await reportPhase(options.trace, "appearance", actorName, corpse.corpseAppearanceFailure);
  } catch (error) {
    if (isCanceled(error)) {
      throw error;
    }
    settlement.corpseAppearanceFailure = describeError(error);
    options.logger?.warn(
      `尸体收尾失败: ${actorName}（${settlement.corpseAppearanceFailure}）`,
      error,
    );
    await reportPhase(options.trace, "appearance", actorName, settlement.corpseAppearanceFailure);
  }

  checkCancel();
  const drop = options.drop === undefined ? inferCorpseDrops : options.drop;
  // `droppedAt` 已写：这一步做过了，补跑不再重写背包。
  if (drop === null || task.droppedAt !== null) {
    return settlement;
  }
  try {
    const outcome = await drop(db, gameId, actorName, dropOptionsOf(subPhase));
    checkCancel();
    if (!outcome.ok) {
      const failure = outcome.reason ?? "未生成掉落";
      settlement.dropFailure = failure;
      options.logger?.warn(`尸体掉落失败: ${actorName}（${failure}）`);
      await reportPhase(options.trace, "drop", actorName, failure);
      return settlement;
    }
    const written = await writeDrops(db, gameId, task, outcome.items);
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
    options.logger?.warn(`尸体掉落失败: ${actorName}（${settlement.dropFailure}）`, error);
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
 * 写掉落：材料、版本号与 `dropped_at` 在同一个事务里。
 *
 * 返回写进去的材料名；标记被抢走时返回 null，什么都不写。
 */
async function writeDrops(
  db: Database,
  gameId: string,
  task: CorpseTaskState,
  items: readonly MaterialDrop[],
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
    const { written } = await addActorMaterials(tx, gameId, task.actorId, task.actorName, items);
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

function dropOptionsOf(options: {
  service: ChatCompletionService;
  logger?: Logger;
  trace?: TraceContext;
}): DropOptions {
  return {
    service: options.service,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  };
}
