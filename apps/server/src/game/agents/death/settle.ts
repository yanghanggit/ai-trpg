import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../debug/trace";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { describeError } from "../../errors";
import {
  listDeathsToSettle,
  listStageIdsOfGame,
  type PendingDeath,
  resetRevivedDeathMarkers,
} from "../../persistence/deaths";
import { refreshCorpseAppearance } from "../appearance";
import { refreshDeathConditions } from "./death-conditions";
import { declareDeath } from "./declare";

/**
 * 死亡宣布与死亡收尾。
 *
 * - `declareDeathSafely`：认领并宣布，同步、无 LLM，至多一次。
 * - `settleCorpse`：情景条件 → 尸体外观，只由宣布成功的调用方使用，至多一次。
 *
 * 宣布是至少一次（认领失败或回滚不留标记）；收尾是至多一次，失败不补账。
 * 掉落是另一件事，不在这里：见 `agents/drop`，由 `finish.ts` 在收尾之后单独调用。
 * 认领语义见 `claimDeath`，取舍见 docs/database.md。
 */

/** 宣布与登记的依赖；不传 `service` 就只宣布。 */
export type DeathSettlementOptions = {
  service?: ChatCompletionService;
  logger?: Logger;
  /** 所属回合的轨迹；子阶段结果写进该回合。 */
  trace?: TraceContext;
};

/** 尸体收尾的产物：两段各自的失败原因。 */
export type CorpseSettlement = {
  conditionsFailure?: string;
  appearanceFailure?: string;
};

/**
 * 清理复活标记后返回本局 hp 归零且未宣布的 actor。
 *
 * 清理指 hp 被抬回正数（复活或外部写入）时清掉旧标记，等下次死亡重新宣布。
 * 循环留给调用方：这里只准备名单，不推进任何收尾。
 */
export async function prepareDeathsToSettle(db: Database, gameId: string): Promise<PendingDeath[]> {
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
} as const;

/** 子阶段失败：写日志与轨迹，并把原因交给调用方决定落进哪条记录。 */
async function reportFailure(
  phase: keyof typeof PHASE_LABELS,
  actorName: string,
  reason: string,
  options: DeathSettlementOptions,
  cause?: unknown,
): Promise<void> {
  const retry = phase === "death" ? "，下次调用会重试" : "";
  options.logger?.warn(`${PHASE_LABELS[phase]}失败: ${actorName}（${reason}）${retry}`, cause);
  await traceEvent(options.trace, {
    event: "phase",
    name: phase,
    status: "failed",
    actorName,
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
    await reportFailure("death", actor.name, reason, options, error);
    return { declared: false, failure: reason };
  }
}

export type CorpseOptions = {
  service: ChatCompletionService;
  /** 致死方式；脱离行动顺位的死亡为 null。 */
  cause: string | null;
  logger?: Logger;
  trace?: TraceContext;
};

/**
 * 死亡收尾：写情景条件，再按它渲染尸体外观。
 *
 * 只由已经宣布成功的调用方使用；宣布阶段已经写过公共事件与记忆，
 * 这里只更新尸体本身，失败不回滚死亡事实。
 *
 * 条件失败会留下只含 `dead` 的兜底行，外观照跑——它读的是那行兜底条件。
 */
export async function settleCorpse(
  db: Database,
  gameId: string,
  actorName: string,
  options: CorpseOptions,
): Promise<CorpseSettlement> {
  const { service, cause, trace } = options;
  const subPhaseOptions = {
    service,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(trace ? { trace } : {}),
  };
  const result: CorpseSettlement = {};

  try {
    const conditions = await refreshDeathConditions(db, gameId, actorName, cause, subPhaseOptions);
    await traceEvent(trace, {
      event: "phase",
      name: "conditions",
      status: conditions.ok ? "ok" : "failed",
      actorName,
      ...(conditions.ok
        ? {}
        : { detail: { reason: conditions.reason ?? "未生成情景条件", fallback: true } }),
    });
    if (!conditions.ok) {
      result.conditionsFailure = conditions.reason ?? "未生成情景条件";
      await reportFailure("conditions", actorName, result.conditionsFailure, options);
    }
  } catch (error) {
    result.conditionsFailure = describeError(error);
    await reportFailure("conditions", actorName, result.conditionsFailure, options, error);
  }

  try {
    const appearance = await refreshCorpseAppearance(db, gameId, actorName, subPhaseOptions);
    if (appearance.ok) {
      await traceEvent(trace, {
        event: "phase",
        name: "appearance",
        status: "ok",
        actorName,
      });
    } else {
      result.appearanceFailure = appearance.reason ?? "未知原因";
      await reportFailure("appearance", actorName, result.appearanceFailure, options);
    }
  } catch (error) {
    result.appearanceFailure = describeError(error);
    await reportFailure("appearance", actorName, result.appearanceFailure, options, error);
  }

  return result;
}
