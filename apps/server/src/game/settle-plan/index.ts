import type { Database } from "../../db/pool";
import { traceEvent } from "../../debug/trace";
import type { ActorPlan } from "../kernel/types";
import { normalizeActorPlan } from "./normalize";
import { settlePlan } from "./plan";
import type { SettleActorPlanOptions, SettlePlanResult } from "./types";

export { normalizeActorPlan } from "./normalize";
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
  const normalizedPlan = plan === null ? null : normalizeActorPlan(plan);
  const result = await settlePlan(db, gameId, actorId, normalizedPlan, loopSuccess, {
    ...(options.trace === undefined ? {} : { trace: options.trace }),
    ...(options.knowledgeRecalls === undefined
      ? {}
      : { knowledgeRecalls: options.knowledgeRecalls }),
    ...(options.rejection === undefined ? {} : { rejection: options.rejection }),
  });

  await traceEvent(options.trace, { event: "plan", actions: normalizedPlan?.actions ?? [] });
  if (!result.ok) {
    await traceEvent(options.trace, {
      event: "rejected",
      code: result.rejectionCode ?? "rejected",
      reason: result.rejection ?? "未知原因",
    });
    return result;
  }
  for (const applied of result.applied ?? []) {
    await traceEvent(options.trace, applied);
  }

  // 外观只交意图：可见穿戴或可见集合变了才算，怎么渲染归编排层。
  if ((result.applied ?? []).some(({ affectsAppearance }) => affectsAppearance === true)) {
    result.appearanceDue = true;
  }
  return result;
}
