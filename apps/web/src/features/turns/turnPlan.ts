/**
 * 草稿怎么读：键上的字、悬停说明、清单，以及真正提交什么。
 *
 * 两种模式：`free` 全部交出去；`wearOnly` 欠外观，只交 `wait` + 认知
 * （服务端在 `appearanceStale` 时只收 `wait` 与换装）。
 */

import {
  MAX_COGNITION_PER_TURN,
  MAX_DIALOGUE_ACTIONS_PER_TURN,
  MAX_NON_DIALOGUE_ACTIONS_PER_TURN,
} from "@ai-trpg/shared";
import type { PlayerAction } from "./api";
import { cognitionKey, type DraftAction, plannedMoveOf, type TurnDraft } from "./turnDraft";
import { moveHint, moveLabel, moveRoute } from "./turnWords";

export type TurnMode = "free" | "wearOnly";

/** 清单上的一行：一项攒下的东西。 */
export type PlannedItem = {
  /** 撤销与列表的身份。 */
  key: string;
  kind: "move" | "cognition";
  /** 主文：`去 守夜塔` / `记下 卡尔`。 */
  text: string;
  /** 补充：`从塔门出去` 这类退到第二行的信息。 */
  detail: string | null;
};

/** 这一回合的额度占用；上限与服务端同值（`@ai-trpg/shared`）。 */
export type PlanQuota = {
  used: { nonDialogue: number; dialogue: number; cognition: number };
  limit: { nonDialogue: number; dialogue: number; cognition: number };
};

/** 一份草稿的读数：页面只渲染这个。 */
export type PlanView = {
  /** 键上的短语，按段给：每段自成一行，段间用 `·` 连（`去 守夜塔` / `记下 1 个称呼`）。 */
  parts: string[];
  /** 键上方悬停说明：按下去会发生什么。 */
  hint: string;
  /** 清单：全部攒下的东西，按落账顺序。 */
  items: PlannedItem[];
  quota: PlanQuota;
};

/** 加动作类型时在这里补一支。 */
function actionItem(action: DraftAction): PlannedItem {
  switch (action.kind) {
    case "move":
      return {
        key: action.key,
        kind: "move",
        text: moveLabel(action.move),
        detail: moveRoute(action.move),
      };
  }
}

function cognitionItems(draft: TurnDraft): PlannedItem[] {
  return draft.cognition.map((entry) => ({
    key: cognitionKey(entry.target),
    kind: "cognition" as const,
    text: `记下 ${entry.name}`,
    detail: null,
  }));
}

function quotaOf(draft: TurnDraft): PlanQuota {
  // 对话类动作加上来时，这里按 `kind` 分两堆。
  return {
    used: { nonDialogue: draft.actions.length, dialogue: 0, cognition: draft.cognition.length },
    limit: {
      nonDialogue: MAX_NON_DIALOGUE_ACTIONS_PER_TURN,
      dialogue: MAX_DIALOGUE_ACTIONS_PER_TURN,
      cognition: MAX_COGNITION_PER_TURN,
    },
  };
}

/**
 * 把草稿读成人话。
 *
 * `wearOnly` 不在这里改写草稿：那几项只是这一回合带不走，撤不撤由玩家决定。
 */
export function describePlan(draft: TurnDraft, mode: TurnMode): PlanView {
  const move = plannedMoveOf(draft);
  const names = draft.cognition.length;
  const items = draft.actions.map(actionItem);
  const cognition = cognitionItems(draft);
  const quota = quotaOf(draft);
  const all = [...items, ...cognition];

  if (mode === "wearOnly") {
    // 这一按是「更新外观」；认知跟着走。攒下的动作这一回合交不出去，由服务端封住。
    const parts = ["更新外观", ...(names === 0 ? [] : [`记下 ${names} 个称呼`])];
    return { parts, hint: "这一身换上并结束本回合", items: all, quota };
  }

  // 攒下的都上主行：动作至多一个，认知用数量概括。
  const parts =
    move === null && names === 0
      ? ["等待"]
      : [
          move === null ? null : moveLabel(move),
          names === 0 ? null : `记下 ${names} 个称呼`,
        ].filter((part) => part !== null);

  const hint =
    move === null
      ? names === 0
        ? "这一回合留在原地，账照记"
        : "把攒下的称呼记进自己的账，结束本回合"
      : names === 0
        ? moveHint(move)
        : `${moveHint(move)}；称呼一起记下`;

  return { parts, hint, items: all, quota };
}

/** 加动作类型时在这里补一支。 */
function requestAction(action: DraftAction): PlayerAction {
  switch (action.kind) {
    case "move":
      return { kind: "move", to: action.move.stageId };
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
