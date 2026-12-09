/**
 * 草稿怎么读：键上的字、悬停说明，以及真正提交什么。
 *
 * 两种模式：`free` 全部交出去；`wearOnly` 欠外观，只交 `wait` + 认知
 * （服务端在 `appearanceStale` 时只收 `wait` 与换装）。
 */

import type { PlayerAction } from "./api";
import { type DraftAction, plannedMoveOf, plannedPickupOf, type TurnDraft } from "./turnDraft";
import { moveHint, moveLabel, pickupHint, pickupLabel } from "./turnWords";

export type TurnMode = "free" | "wearOnly";

/** 一份草稿的读数：页面只渲染这个。 */
export type PlanView = {
  /** 键上的短语，按段给：每段自成一行，段间用 `·` 连（`去 守夜塔` / `记下 1 个称呼`）。 */
  parts: string[];
  /** 键上方悬停说明：按下去会发生什么。 */
  hint: string;
};

/**
 * 把草稿读成人话。
 *
 * `wearOnly` 不在这里改写草稿：那几项只是这一回合带不走，撤不撤由玩家决定。
 */
export function describePlan(draft: TurnDraft, mode: TurnMode): PlanView {
  const move = plannedMoveOf(draft);
  const pickup = plannedPickupOf(draft);
  const names = draft.cognition.length;

  if (mode === "wearOnly") {
    // 这一按是「更新外观」；认知跟着走。攒下的动作这一回合交不出去，由服务端封住。
    const parts = ["更新外观", ...(names === 0 ? [] : [`记下 ${names} 个称呼`])];
    return { parts, hint: "这一身换上并结束本回合" };
  }

  // 攒下的都上主行：一格动作（走或拾起），认知用数量概括。
  const action = move === null ? (pickup === null ? null : pickupLabel(pickup)) : moveLabel(move);
  const parts =
    action === null && names === 0
      ? ["等待"]
      : [action, names === 0 ? null : `记下 ${names} 个称呼`].filter((part) => part !== null);

  const actionHint = move === null ? (pickup === null ? null : pickupHint(pickup)) : moveHint(move);
  const hint =
    actionHint === null
      ? names === 0
        ? "这一回合留在原地，账照记"
        : "把攒下的称呼记进自己的账，结束本回合"
      : names === 0
        ? actionHint
        : `${actionHint}；称呼一起记下`;

  return { parts, hint };
}

/** 加动作类型时在这里补一支。 */
function requestAction(action: DraftAction): PlayerAction {
  switch (action.kind) {
    case "move":
      return { kind: "move", to: action.move.stageId };
    case "pickup":
      return { kind: "pickup", anchor: action.pickup.anchor, item: action.pickup.item };
  }
}

/** 一次提交的请求体：动作按落账顺序，认知不占名额。 */
export type DraftRequest = {
  actions: PlayerAction[];
  identities?: { target: string; name: string }[];
};

/** 草稿 → 请求体。空草稿是 `wait`：它也是一次真实的回合，不是空记录。 */
export function toRequest(draft: TurnDraft, mode: TurnMode): DraftRequest {
  const actions =
    mode === "wearOnly" ? [{ kind: "wait" } as PlayerAction] : draft.actions.map(requestAction);
  return {
    actions: actions.length === 0 ? [{ kind: "wait" }] : actions,
    ...(draft.cognition.length === 0
      ? {}
      : {
          identities: draft.cognition.map((entry) => ({
            target: entry.target,
            name: entry.name,
          })),
        }),
  };
}
