import { GameError } from "../errors";
import type {
  ActionKind,
  CarriedActionKind,
  DeclaredActionKind,
  EventActionKind,
} from "../kernel/actor-action";
import { ACTION_KINDS, actionsInPhase, ENGINE_ACTION_KINDS } from "./catalog";

/**
 * 角色可用的行动：固有动作 ∪ 道具授予（槽位携带 ∪ 持有携带）；顺序固定，不随合并顺序变化。
 *
 * 工具列表、提示词里的动作列举、结算前的授权都用这一份能力视图，
 * 具体由哪件道具授予由 `ActionGrant` 列表回答。
 */
export function allowedActionKinds(
  innateActions: readonly DeclaredActionKind[],
  grants: readonly { kind: CarriedActionKind }[] = [],
): ActionKind[] {
  const available = new Set<ActionKind | EventActionKind>([
    ...ENGINE_ACTION_KINDS,
    ...innateActions,
    ...grants.map((grant) => grant.kind),
  ]);
  return actionsInPhase(ACTION_KINDS, "actor-turn").filter((kind) => available.has(kind));
}

/** 结算前的权威校验：`allowedActions` 是已经合并过携带者动作的可用清单。 */
export function assertActionAllowed(
  allowedActions: readonly ActionKind[],
  kind: ActionKind,
  actorName: string,
  /** 这个动作为什么不可用；省略时用通用文案。 */
  reason?: string,
): void {
  if (allowedActions.includes(kind)) {
    return;
  }
  // actorName 就是实体的名字，CLI 与日志直接用它定位。
  throw new GameError("invalid_action", reason ?? `${actorName}不能使用动作: ${kind}`);
}
