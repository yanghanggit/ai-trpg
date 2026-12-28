import type { Database } from "../../db/pool";
import { traceEvent } from "../../debug/trace";
import type { ActorPlan } from "../kernel/plan";
import { applyActorPlanTransaction } from "./apply";
import { normalizeActorPlan } from "./normalize";
import type { ApplyActorPlanOptions, ApplyActorPlanResult } from "./types";

const EMPTY_PLAN_NOTE = "本轮没有提交任何行动，已按 wait 兜底；原地观望请显式提交 wait。";
const UNFINISHED_PLAN_NOTE = "本轮没有完成计划，已按 wait 兜底。";

function hasPlanContent(plan: ActorPlan | null): plan is ActorPlan {
  if (plan === null) {
    return false;
  }
  return (
    plan.actions.length > 0 ||
    (plan.identities?.length ?? 0) > 0 ||
    (plan.routes?.length ?? 0) > 0 ||
    (plan.routeFailures?.length ?? 0) > 0
  );
}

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
  const normalized = plan === null ? null : normalizeActorPlan(plan);
  const fallback = options.rejection === undefined && !hasPlanContent(normalized);
  const settledPlan: ActorPlan | null = fallback ? { actions: [{ kind: "wait" }] } : normalized;
  const waitFallbackNote = fallback
    ? (options.waitFallbackNote ?? (loopSuccess ? EMPTY_PLAN_NOTE : UNFINISHED_PLAN_NOTE))
    : options.waitFallbackNote;
  const submittedKinds = plan?.actions.map((action) => action.kind) ?? [];
  const settledKinds = settledPlan?.actions.map((action) => action.kind) ?? [];
  const orderNote =
    submittedKinds.length === settledKinds.length &&
    submittedKinds.some((kind, index) => kind !== settledKinds[index])
      ? `本轮提交顺序与执行顺序不同，按默认顺序执行：${settledKinds.join(" → ")}。`
      : undefined;
  await traceEvent(options.trace, { event: "plan", actions: settledPlan?.actions ?? [] });
  const settled = await applyActorPlanTransaction(db, gameId, actorId, settledPlan, {
    ...(options.trace === undefined ? {} : { trace: options.trace }),
    ...(options.knowledgeRecalls === undefined
      ? {}
      : { knowledgeRecalls: options.knowledgeRecalls }),
    ...(options.rejection === undefined ? {} : { rejection: options.rejection }),
    ...(waitFallbackNote === undefined ? {} : { waitFallbackNote }),
    ...(orderNote === undefined ? {} : { orderNote }),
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
