import type { Database } from "../../db/pool";
import { traceEvent } from "../../debug/trace";
import type { ActorPlan } from "../kernel/types";
import { settlePlan } from "./plan";
import type { SettleActorPlanOptions, SettlePlanResult } from "./types";

export type { SettleActorPlanOptions, SettlePlanResult } from "./types";

/**
 * 一次 actor 计划的落账：一个事务提交，事务外只补轨迹与「该重算外观」的意图。
 *
 * 这里不决定一次动作扣多少血——那是 `../settlement` 的事；本模块只负责把计划的各项
 * 后果写进账本。状态效果、效果结算、词缀与名称审计都归编排层，不在这里跑。
 */
export async function settleActorPlan(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan | null,
  loopSuccess: boolean,
  options: SettleActorPlanOptions = {},
): Promise<SettlePlanResult> {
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
    return settlement.result;
  }
  for (const applied of settlement.result.applied ?? []) {
    await traceEvent(options.trace, applied);
  }

  // 换装编辑不是回合：外观欠着，等玩家交出去那一次再重算。
  if (options.countsAsTurn === false) {
    return settlement.result;
  }

  // 外观只交意图：换装与欠着的交接算，可见集合的变化归编排层。
  if (
    (settlement.result.applied ?? []).some(({ affectsAppearance }) => affectsAppearance === true) ||
    settlement.result.appearanceStale === true
  ) {
    settlement.result.appearanceDue = true;
  }
  return settlement.result;
}
