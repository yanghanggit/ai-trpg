import type { Database } from "../../db/pool";
import { traceEvent } from "../../debug/trace";
import { runAffixPhase } from "../agents/affixes";
import { runEffectSettlement } from "../agents/effect-settlement";
import type { ActorPlan } from "../kernel/types";
import { auditTurnNameLeaks, nameAuditEnabled, nameAuditSince } from "../name-audit";
import { appearanceNeedsUpdate, runStatusEffectPhase } from "../status-effects";
import { settlePlan } from "./plan";
import type { SettleActorPlanOptions, SettlePlanResult } from "./types";

export type { SettleActorPlanOptions, SettlePlanResult } from "./types";

/**
 * 一次 actor 计划的落账：计算端（一个事务）提交，事务外补词缀与「该重算外观」的意图。
 *
 * 这里不决定一次动作扣多少血——那是 `../settlement` 的事；本模块只负责把计划的各项
 * 后果写进账本，并在同一个事务边界内决定哪些阶段先提交。
 *
 * LLM 不进入数据库事务。事务外只做增量：词缀阶段的任何失败（含未配置 service）都只丢
 * 增量，不回滚默认效果，也不阻断随后的死亡阶段；外观只交意图，渲染归 `game-ops`。
 */
export async function settleActorPlan(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan | null,
  loopSuccess: boolean,
  options: SettleActorPlanOptions = {},
): Promise<SettlePlanResult> {
  const nameAuditStartedAt = nameAuditSince();
  const auditNames = async (): Promise<void> => {
    if (!(options.auditNameLeaks ?? nameAuditEnabled())) {
      return;
    }
    await auditTurnNameLeaks(db, gameId, nameAuditStartedAt, {
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.trace ? { trace: options.trace } : {}),
    });
  };

  // 关窗点：进了写事务这一回合就必须跑完，取消不再生效。
  await options.onStep?.("applying");
  const settlement = await settlePlan(db, gameId, actorId, plan, loopSuccess, options.trace, {
    countsAsTurn: options.countsAsTurn ?? true,
  });

  await traceEvent(options.trace, { event: "plan", actions: plan?.actions ?? [] });
  if (!settlement.result.ok) {
    await traceEvent(options.trace, {
      event: "rejected",
      code: settlement.result.rejectionCode ?? "rejected",
      reason: settlement.result.rejection ?? "未知原因",
    });
    await auditNames();
    return settlement.result;
  }
  for (const applied of settlement.result.applied ?? []) {
    await traceEvent(options.trace, applied);
  }

  // 换装编辑不是回合：没有词缀、没有外观重算、也不会有人死。这一趟到此为止。
  if (options.countsAsTurn === false) {
    await auditNames();
    return settlement.result;
  }

  await options.onStep?.("finalizing");
  // 回合后的时长维护先于死亡编排：DOT/HOT 造成死亡时，由编排层接手宣布与收尾。
  const status = await runStatusEffectPhase(db, gameId, actorId, {
    ...(options.trace ? { trace: options.trace } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
  });
  // 先算完，再补；失败只丢增量。
  const effectSettlement =
    status === undefined
      ? undefined
      : await runEffectSettlement(db, gameId, actorId, status, {
          ...(options.inferenceService ? { service: options.inferenceService } : {}),
          ...(options.trace ? { trace: options.trace } : {}),
          ...(options.logger ? { logger: options.logger } : {}),
        });
  // 词缀先跑：每个道具各自结算，一个失败只丢自己的增量，不影响其余，也不影响已提交的默认效果。
  for (const request of settlement.result.affixRequests ?? []) {
    await runAffixPhase(db, gameId, request, options.service, options.trace, options.logger);
  }

  // 外观只交意图：换装、欠着的交接、可见集合变了都算，渲染与失败处理归编排层。
  const effectsChangedAppearance =
    (status !== undefined && appearanceNeedsUpdate(status)) ||
    effectSettlement?.appearanceChanged === true;
  if (
    (settlement.result.applied ?? []).some(({ affectsAppearance }) => affectsAppearance === true) ||
    settlement.result.appearanceStale === true ||
    effectsChangedAppearance
  ) {
    settlement.result.appearanceDue = true;
  }

  await auditNames();
  return settlement.result;
}
