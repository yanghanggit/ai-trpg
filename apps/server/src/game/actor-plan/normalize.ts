import { actionClassOf } from "../actions/catalog";
import type { ActorAction } from "../kernel/actor-action";
import type { ActorPlan } from "../kernel/plan/actor";

export const EMPTY_PLAN_NOTE = "本回合没有提交任何行动，已按 wait 兜底；原地观望请显式提交 wait。";
const UNFINISHED_PLAN_NOTE = "本回合没有终结计划，已按 wait 兜底。";

export function isMovementAction(
  action: Pick<ActorAction, "kind">,
): action is Extract<ActorAction, { kind: "move" | "teleport" }> {
  return action.kind === "move" || action.kind === "teleport";
}

/** 对话段恒在动作段之前，两段内部保持提交顺序。 */
export function normalizeActorPlan(plan: ActorPlan): ActorPlan {
  const { actions } = plan;
  const dialogue = actions.filter((action) => actionClassOf(action.kind) === "dialogue");
  if (dialogue.length === 0 || dialogue.length === actions.length) {
    return plan;
  }
  const segment = actions.filter((action) => actionClassOf(action.kind) !== "dialogue");
  return { ...plan, actions: [...dialogue, ...segment] };
}

export function hasPlanContent(plan: ActorPlan | null): plan is ActorPlan {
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

export type CanonicalActorPlan = {
  plan: ActorPlan | null;
  waitFallbackNote?: string;
  orderNote?: string;
};

/** 把提交计划整理成待落账形状：排序、空计划按 wait 兜底，并留下附注。 */
export function canonicalizeActorPlan(
  plan: ActorPlan | null,
  options: { loopSuccess: boolean; waitFallbackNote?: string; allowFallback?: boolean },
): CanonicalActorPlan {
  const normalized = plan === null ? null : normalizeActorPlan(plan);
  const fallback = options.allowFallback !== false && !hasPlanContent(normalized);
  const settledPlan: ActorPlan | null = fallback ? { actions: [{ kind: "wait" }] } : normalized;
  const waitFallbackNote = fallback
    ? (options.waitFallbackNote ?? (options.loopSuccess ? EMPTY_PLAN_NOTE : UNFINISHED_PLAN_NOTE))
    : options.waitFallbackNote;
  const submittedKinds = plan?.actions.map((action) => action.kind) ?? [];
  const settledKinds = settledPlan?.actions.map((action) => action.kind) ?? [];
  const orderNote =
    submittedKinds.length === settledKinds.length &&
    submittedKinds.some((kind, index) => kind !== settledKinds[index])
      ? `本回合提交顺序与执行顺序不同，按默认顺序执行：${settledKinds.join(" → ")}。`
      : undefined;
  return {
    plan: settledPlan,
    ...(waitFallbackNote === undefined ? {} : { waitFallbackNote }),
    ...(orderNote === undefined ? {} : { orderNote }),
  };
}
