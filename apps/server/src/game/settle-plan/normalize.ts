import type { ActorAction, ActorPlan } from "../kernel/types";

export function isMovementAction(
  action: Pick<ActorAction, "kind">,
): action is Extract<ActorAction, { kind: "move" | "teleport" }> {
  return action.kind === "move" || action.kind === "teleport";
}

/** 位移动作恒排最后，其余动作保持原相对顺序。 */
export function normalizeActorPlan(plan: ActorPlan): ActorPlan {
  const { actions } = plan;
  const firstMovement = actions.findIndex(isMovementAction);
  if (firstMovement === -1) {
    return plan;
  }
  if (actions.slice(firstMovement).every(isMovementAction)) {
    return plan;
  }
  const rest = actions.filter((action) => !isMovementAction(action));
  const movement = actions.filter(isMovementAction);
  return { ...plan, actions: [...rest, ...movement] };
}
