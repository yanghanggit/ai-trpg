import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../debug/trace";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { describeError } from "../../errors";
import type { DeathSettlement } from "../../kernel/types";
import { findActiveDeathTask } from "../../persistence/death-tasks";
import {
  listDeathsToSettle,
  listStageIdsOfGame,
  type PendingDeath,
  resetRevivedDeathMarkers,
} from "../../persistence/deaths";
import { refreshCorpseAppearance } from "../appearance";
import { refreshDeathConditions } from "./death-conditions";
import { declareDeath } from "./declare";
import { dropCorpseMaterials } from "./drop";

/**
 * 死亡收尾分成两段：
 * - `declareDeath`：认领并宣布，同步、无 LLM；
 * - `settleDeathArtifacts`：情景条件 → 尸体外观 → 掉落，可被放进独立 death 作业。
 *
 * 游戏编排里宣布必须紧贴击杀动作，尸体推理则可以和后续 actor 并发；
 * `settleDeath` 仍保留为两段一起跑的开发/维护入口。
 *
 * 幂等分两段，不要混为一谈：
 * - 宣布是至少一次。认领失败或事务回滚都不写标记，下次扫描会重试。
 * - 条件、外观与掉落是至多一次。它们排在认领之后，每次认领只跑一次，失败了不补账。
 *   条件失败会留下一行只含 `dead` 的兜底条件，后两段因此不会读到活人的空条件。
 *
 * 认领语义见 `claimDeath`，取舍见 docs/database.md。
 */

/** 收尾一个死者的依赖：不传 service 就只跑宣布。 */
export type DeathSettlementOptions = {
  service?: ChatCompletionService;
  logger?: Logger;
  /** 触发这次收尾的回合轨迹；子阶段结果写进该回合。 */
  trace?: TraceContext;
  /** 致死动作种类；不给就从当前死亡任务里读。 */
  cause?: string | null;
};

/** 尸体收尾的产物；不包含宣布结果。 */
export type DeathArtifactResult = {
  dropped: string[];
  conditionsFailure?: string;
  appearanceFailure?: string;
  dropFailure?: string;
};

/**
 * 取这一局当前待收尾的死者。
 *
 * 包含一次维护性清理：hp 被抬回正数（复活或外部写入）时清掉旧标记，等下次死亡重新
 * 宣布。这个清理没有 per-actor 的归宿——框架里 hp 只降不升，复活目前不存在于框架，
 * 只来自脚本或旧数据——所以它跟着扫描走，而不是跟着某一个人的收尾走。
 */
export async function scanDeathsToSettle(db: Database, gameId: string): Promise<PendingDeath[]> {
  const stageIds = await listStageIdsOfGame(db, gameId);
  if (stageIds.length === 0) {
    return [];
  }
  await resetRevivedDeathMarkers(db, stageIds);
  return listDeathsToSettle(db, gameId);
}

/** 各段自己的日志标签；失败记账都从这里取。 */
const PHASE_LABELS = {
  death: "死亡宣布",
  conditions: "情景条件",
  appearance: "尸体外观",
  drop: "尸体掉落",
} as const;

/** 子阶段失败：写日志与轨迹，并把原因交给调用方决定落进哪条记录。 */
async function reportFailure(
  phase: keyof typeof PHASE_LABELS,
  actor: { name: string },
  reason: string,
  options: DeathSettlementOptions,
  cause?: unknown,
): Promise<void> {
  const retry = phase === "death" ? "，下次调用会重试" : "";
  options.logger?.warn(`${PHASE_LABELS[phase]}失败: ${actor.name}（${reason}）${retry}`, cause);
  await traceEvent(options.trace, {
    event: "phase",
    name: phase,
    status: "failed",
    actorName: actor.name,
    detail: { reason },
  });
}

/**
 * 宣布一个死者；成功返回 true。
 *
 * 失败只写日志/轨迹，不抛：调用方（行动落账、CLI）不该因为一具尸体没写好而失败。
 */
export async function declareDeathSafely(
  db: Database,
  gameId: string,
  actor: PendingDeath,
  options: DeathSettlementOptions = {},
): Promise<{ declared: boolean; failure?: string }> {
  try {
    // 输了认领：别人已经宣布，或死者刚复活。
    const declared = await declareDeath(db, gameId, actor, {
      ...(options.trace ? { trace: options.trace } : {}),
      ...(options.logger ? { logger: options.logger } : {}),
    });
    if (!declared) {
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
    const reason = describeError(error);
    await reportFailure("death", actor, reason, options, error);
    return { declared: false, failure: reason };
  }
}

/**
 * 尸体收尾：不碰宣布，不读死亡标记。
 *
 * 顺序固定：情景条件 → 尸体外观 → 掉落。前两者是「输入 → 投影」：条件是短事实，
 * 外观只按公式消费它；掉落读条件，所以不再受外观成败影响。
 *
 * 只由已经宣布成功的调用方使用；声明阶段已经写过公共事件与记忆，
 * 这里只更新尸体本身，失败不回滚死亡事实。
 */
export async function settleDeathArtifacts(
  db: Database,
  gameId: string,
  actor: Pick<PendingDeath, "id" | "name" | "stageId">,
  options: DeathSettlementOptions = {},
): Promise<DeathArtifactResult> {
  const { service, trace } = options;
  const result: DeathArtifactResult = { dropped: [] };
  if (!service) {
    return result;
  }
  const subPhaseOptions = {
    service,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(trace ? { trace } : {}),
  };
  const cause = await resolveCause(db, gameId, actor.id, options.cause);

  // 条件排在最前面：外观与掉落都读它，它没写成就没有「这具尸体长什么样」。
  try {
    const conditions = await refreshDeathConditions(db, gameId, actor.name, cause, subPhaseOptions);
    await traceEvent(trace, {
      event: "phase",
      name: "conditions",
      status: conditions.ok ? "ok" : "failed",
      actorName: actor.name,
      ...(conditions.ok
        ? {}
        : { detail: { reason: conditions.reason ?? "未生成情景条件", fallback: true } }),
    });
    if (!conditions.ok) {
      result.conditionsFailure = conditions.reason ?? "未生成情景条件";
      await reportFailure("conditions", actor, result.conditionsFailure, options);
    }
  } catch (error) {
    result.conditionsFailure = describeError(error);
    await reportFailure("conditions", actor, result.conditionsFailure, options, error);
  }

  // 尸体外观排在掉落之前：掉落要读刚写下的情景条件。
  try {
    const appearance = await refreshCorpseAppearance(db, gameId, actor.name, subPhaseOptions);
    if (appearance.ok) {
      await traceEvent(trace, {
        event: "phase",
        name: "appearance",
        status: "ok",
        actorName: actor.name,
      });
    } else {
      result.appearanceFailure = appearance.reason ?? "未知原因";
      await reportFailure("appearance", actor, result.appearanceFailure, options);
    }
  } catch (error) {
    result.appearanceFailure = describeError(error);
    await reportFailure("appearance", actor, result.appearanceFailure, options, error);
  }

  try {
    const drop = await dropCorpseMaterials(db, gameId, actor.name, subPhaseOptions);
    if (!drop.ok) {
      result.dropFailure = drop.reason ?? "未知原因";
      await reportFailure("drop", actor, result.dropFailure, options);
    } else {
      result.dropped = drop.dropped;
      await traceEvent(trace, {
        event: "phase",
        name: "drop",
        status: "ok",
        actorName: actor.name,
        detail: { items: drop.dropped },
      });
    }
  } catch (error) {
    result.dropFailure = describeError(error);
    await reportFailure("drop", actor, result.dropFailure, options, error);
  }

  return result;
}

/**
 * 收尾一个死者：宣布 → 尸体外观 → 掉落。
 *
 * 开发期 CLI 与维护入口用它；游戏编排走拆分后的宣布 + 异步收尾。
 * 业务失败写在返回值里，不抛。
 */
export async function settleDeath(
  db: Database,
  gameId: string,
  actor: PendingDeath,
  options: DeathSettlementOptions = {},
): Promise<DeathSettlement> {
  const settlement: DeathSettlement = { actorName: actor.name, declared: false, dropped: [] };
  const declared = await declareDeathSafely(db, gameId, actor, options);
  if (declared.failure !== undefined) {
    settlement.failure = declared.failure;
  }
  if (!declared.declared) {
    return settlement;
  }
  settlement.declared = true;
  const artifacts = await settleDeathArtifacts(db, gameId, actor, options);
  settlement.dropped = artifacts.dropped;
  if (artifacts.conditionsFailure !== undefined) {
    settlement.conditionsFailure = artifacts.conditionsFailure;
  }
  if (artifacts.appearanceFailure !== undefined) {
    settlement.appearanceFailure = artifacts.appearanceFailure;
  }
  if (artifacts.dropFailure !== undefined) {
    settlement.dropFailure = artifacts.dropFailure;
  }
  return settlement;
}

/** 致死方式跟着死亡任务走：作业路径手上只有任务行，CLI 可以显式传。 */
async function resolveCause(
  db: Database,
  gameId: string,
  actorId: string,
  explicit: string | null | undefined,
): Promise<string | null> {
  if (explicit !== undefined) {
    return explicit;
  }
  const task = await findActiveDeathTask(db, gameId, actorId);
  return task?.cause ?? null;
}

/** 把一个 `DeathSettlement` 归并成任务错误；没有错误时返回 null。 */
export function deathTaskError(settlement: DeathSettlement): string | null {
  const reasons = [
    settlement.failure,
    settlement.conditionsFailure,
    settlement.appearanceFailure,
    settlement.dropFailure,
  ].filter((reason): reason is string => reason !== undefined);
  return reasons.length === 0 ? null : reasons.join("；");
}
