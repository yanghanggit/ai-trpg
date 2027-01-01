import type { Database } from "../../db/pool";
import { traceEvent } from "../../var-files/trace";
import type { ActorPlan } from "../kernel/plan/actor";
import { applyActorPlanTransaction, validateActorPlanTransaction } from "./apply";
import { canonicalizeActorPlan } from "./normalize";
import type { ApplyActorPlanOptions, ApplyActorPlanResult } from "./types";

/**
 * 一次 actor 计划的落账：一个事务提交，事务外只补轨迹与「该重算外观」的意图。
 *
 * 这里不决定一次动作扣多少血——那是 `../hit-settlement` 的事；本模块只把计划的各项
 * 后果写进账本。状态效果、效果结算、词缀与名称审计归编排层，不在事务内跑。
 *
 * 传入计划时结果必带回这份计划（是否落账看 `ok`）；`plan` 为 null 只来自解析前的拒绝。
 */
export async function applyActorPlan(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan,
  loopSuccess: boolean,
  options?: ApplyActorPlanOptions,
): Promise<ApplyActorPlanResult & { plan: ActorPlan }>;
export async function applyActorPlan(
  db: Database,
  gameId: string,
  actorId: string,
  plan: null,
  loopSuccess: boolean,
  options?: ApplyActorPlanOptions,
): Promise<ApplyActorPlanResult>;
export async function applyActorPlan(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan | null,
  loopSuccess: boolean,
  options: ApplyActorPlanOptions = {},
): Promise<ApplyActorPlanResult> {
  // 关窗点：进了写事务这一回合就必须跑完，取消不再生效。
  await options.onStep?.("applying");
  const canonical = canonicalizeActorPlan(plan, {
    loopSuccess,
    ...(options.rejection === undefined ? {} : { allowFallback: false }),
    ...(options.waitFallbackNote === undefined
      ? {}
      : { waitFallbackNote: options.waitFallbackNote }),
  });
  const settledPlan = canonical.plan;
  const waitFallbackNote = canonical.waitFallbackNote;
  const orderNote = canonical.orderNote ?? options.orderNote;
  if (options.tracePlan !== false) {
    await traceEvent(options.trace, { event: "plan", actions: settledPlan?.actions ?? [] });
  }
  const settled = await applyActorPlanTransaction(db, gameId, actorId, settledPlan, {
    ...(options.trace === undefined ? {} : { trace: options.trace }),
    ...(options.knowledgeRecalls === undefined
      ? {}
      : { knowledgeRecalls: options.knowledgeRecalls }),
    ...(options.rejection === undefined ? {} : { rejection: options.rejection }),
    ...(waitFallbackNote === undefined ? {} : { waitFallbackNote }),
    ...(orderNote === undefined ? {} : { orderNote }),
    ...(options.consumePlanId === undefined ? {} : { consumePlanId: options.consumePlanId }),
  });
  const result: ApplyActorPlanResult = { ...settled, plan: settledPlan };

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

/** 建 plan 时的当期校验：与落账同一套检查与拒绝记忆，通过则不写世界。 */
export async function validateActorPlan(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan,
  options: Pick<ApplyActorPlanOptions, "trace" | "knowledgeRecalls"> = {},
): Promise<{ ok: boolean; rejection?: string; rejectionCode?: string }> {
  const validated = await validateActorPlanTransaction(db, gameId, actorId, plan, {
    ...(options.trace === undefined ? {} : { trace: options.trace }),
    ...(options.knowledgeRecalls === undefined
      ? {}
      : { knowledgeRecalls: options.knowledgeRecalls }),
  });
  if (!validated.ok) {
    await traceEvent(options.trace, {
      event: "rejected",
      code: validated.rejectionCode ?? "rejected",
      reason: validated.rejection ?? "未知原因",
    });
  }
  return {
    ok: validated.ok,
    ...(validated.rejection === undefined ? {} : { rejection: validated.rejection }),
    ...(validated.rejectionCode === undefined ? {} : { rejectionCode: validated.rejectionCode }),
  };
}
