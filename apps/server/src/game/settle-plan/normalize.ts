import { actionClassOf } from "../actions";
import type { ActorAction } from "../kernel/actor-action";
import type { ActorPlan } from "../kernel/plan";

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
