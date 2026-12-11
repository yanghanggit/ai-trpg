/**
 * 草稿怎么读：键上的字、悬停说明，以及真正提交什么。
 *
 * 两种模式：`free` 全部交出去；`wearOnly` 欠外观，只交 `wait` + 称呼
 * （服务端在 `appearanceStale` 时只收 `wait` 与换装）。
 */

import type { PlayerAction } from "./api";
import type { DraftAction, TurnDraft } from "./turnDraft";
import {
  announceHint,
  announceLabel,
  dialogueHint,
  dialogueLabel,
  moveHint,
  moveLabel,
  pickupHint,
  pickupLabel,
} from "./turnWords";

export type TurnMode = "free" | "wearOnly";

/** 一份草稿的读数：页面只渲染这个。 */
export type PlanView = {
  /** 键上的短语，按段给：每段自成一行，段间用 `·` 连（`去 守夜塔` / `记下 1 个称呼`）。 */
  parts: string[];
  /** 键上方悬停说明：按下去会发生什么。 */
  hint: string;
};

/**
 * 一条动作这一回合交不交：放下还没写的宣告与对话交不出去（服务端要非空 message），
 * 其余照交。键上写什么、请求体发什么，都问这一处。
 */
function submitted(entry: DraftAction): boolean {
  switch (entry.kind) {
    case "announce":
      return entry.announce.message.trim() !== "";
    case "dialogue":
      return entry.dialogue.message.trim() !== "";
    default:
      return true;
  }
}

/** 键上那一段：顺序就是草稿里的顺序，不在读的时候重排。 */
function partOf(entry: DraftAction): string {
  switch (entry.kind) {
    case "move":
      return moveLabel(entry.move);
    case "pickup":
      return pickupLabel(entry.pickup);
    case "announce":
      return announceLabel();
    case "dialogue":
      return dialogueLabel(entry.dialogue);
  }
}

function hintOf(entry: DraftAction): string {
  switch (entry.kind) {
    case "move":
      return moveHint(entry.move);
    case "pickup":
      return pickupHint(entry.pickup);
    case "announce":
      return announceHint();
    case "dialogue":
      return dialogueHint(entry.dialogue);
  }
}

/**
 * 把草稿读成人话。
 *
 * `wearOnly` 不在这里改写草稿：那几项只是这一回合带不走，撤不撤由玩家决定。
 */
export function describePlan(draft: TurnDraft, mode: TurnMode): PlanView {
  const names = draft.identities.length;
  const namePart = names === 0 ? null : `记下 ${names} 个称呼`;

  if (mode === "wearOnly") {
    // 动作这一回合交不出去（服务端封住），称呼跟着这一按走。
    return {
      parts: ["更新外观", ...(namePart === null ? [] : [namePart])],
      hint: "这一身换上并结束本回合",
    };
  }

  const actions = draft.actions.filter(submitted);
  const parts = [...actions.map(partOf), namePart].filter((part) => part !== null);
  if (parts.length === 0) {
    return { parts: ["等待"], hint: "这一回合留在原地，账照记" };
  }
  const doing = actions.map(hintOf).join("；");
  // 只有称呼时不必说「在做什么」；有动作就串成一句，收本回合的那一句统一加在末尾。
  const hint =
    doing === ""
      ? "把攒下的称呼记进自己的账，结束本回合"
      : `${doing}${namePart === null ? "" : "；称呼一起记下"}，结束本回合`;
  return { parts, hint };
}

/** 加动作类型时在这里补一支。 */
function requestAction(action: DraftAction): PlayerAction {
  switch (action.kind) {
    case "move":
      return {
        kind: "move",
        to: action.move.stageId,
        fromAnchor: action.move.anchorLabel,
      };
    case "pickup":
      return { kind: "pickup", anchor: action.pickup.anchor, item: action.pickup.item };
    case "announce":
      return { kind: "announce", message: action.announce.message.trim() };
    case "dialogue":
      return {
        kind: action.dialogue.kind,
        target: action.dialogue.target,
        message: action.dialogue.message.trim(),
      };
  }
}

/** 一次提交的请求体：动作按落账顺序，称呼不占名额。 */
export type DraftRequest = {
  actions: PlayerAction[];
  identities?: { target: string; name: string }[];
};

/** 草稿 → 请求体。空草稿是 `wait`：它也是一次真实的回合，不是空记录。 */
export function toRequest(draft: TurnDraft, mode: TurnMode): DraftRequest {
  const actions =
    mode === "wearOnly"
      ? [{ kind: "wait" } as PlayerAction]
      : draft.actions.filter(submitted).map(requestAction);
  return {
    actions: actions.length === 0 ? [{ kind: "wait" }] : actions,
    ...(draft.identities.length === 0 ? {} : { identities: draft.identities }),
  };
}
