/** 草稿读数与请求体；换装净差量由服务器在确认时并入。 */

import type { PlayerAction } from "@ai-trpg/api-client/orchestration";
import type { StageTrueNameOf } from "../games/useStageRoster";
import type { DraftAction, TurnDraft } from "./turnDraft";
import {
  announceHint,
  announceLabel,
  dialogueHint,
  dialogueLabel,
  emanateHint,
  emanateLabel,
  moveHint,
  moveLabel,
  pickupHint,
  pickupLabel,
} from "./turnWords";

/** 一份草稿的读数：页面只渲染这个。 */
export type PlanView = {
  /** 键上的短语，按段给：每段自成一行，段间用 `·` 连（`去 守夜塔` / `说话`）。 */
  parts: string[];
  /** 键上方悬停说明：按下去会发生什么。 */
  hint: string;
};

/** 空宣告与空对话不进请求体；键与请求体共用这一判断。 */
function submitted(entry: DraftAction): boolean {
  switch (entry.kind) {
    case "announce":
      return entry.announce.message.trim() !== "";
    case "emanate":
      return entry.emanate.message.trim() !== "";
    case "dialogue":
      return entry.dialogue.message.trim() !== "";
    default:
      return true;
  }
}

export type PlanOptions = {
  wearChanged?: boolean;
  trueStageNameOf?: StageTrueNameOf | null;
};

function partOf(entry: DraftAction, trueStageNameOf: StageTrueNameOf | null): string {
  switch (entry.kind) {
    case "move":
      return moveLabel(entry.move, trueStageNameOf?.(entry.move.stageId)?.name ?? null);
    case "pickup":
      return pickupLabel(entry.pickup);
    case "announce":
      return announceLabel();
    case "emanate":
      return emanateLabel();
    case "dialogue":
      return dialogueLabel(entry.dialogue);
  }
}

function hintOf(entry: DraftAction, trueStageNameOf: StageTrueNameOf | null): string {
  switch (entry.kind) {
    case "move":
      return moveHint(entry.move, trueStageNameOf?.(entry.move.stageId)?.name ?? null);
    case "pickup":
      return pickupHint(entry.pickup);
    case "announce":
      return announceHint();
    case "emanate":
      return emanateHint();
    case "dialogue":
      return dialogueHint(entry.dialogue);
  }
}

/** 键上的字与悬停说明；换装净变化时服务器把它放在动作最前面。 */
export function describePlan(draft: TurnDraft, options: PlanOptions = {}): PlanView {
  const wear = options.wearChanged === true;
  const trueStageNameOf = options.trueStageNameOf ?? null;
  const actions = draft.actions.filter(submitted);
  const parts = [
    ...(wear ? ["换装"] : []),
    ...actions.map((entry) => partOf(entry, trueStageNameOf)),
  ];
  if (parts.length === 0) {
    return { parts: ["等待"], hint: "这一回合留在原地，账照记" };
  }
  const doing = [
    ...(wear ? ["换好这一身"] : []),
    ...actions.map((entry) => hintOf(entry, trueStageNameOf)),
  ].join("；");
  return { parts, hint: `${doing}，结束本回合` };
}

/** 加动作类型时在这里补一支。 */
function requestAction(action: DraftAction): PlayerAction {
  switch (action.kind) {
    case "move":
      return {
        kind: "move",
        targetStageSeq: action.move.stageSeq,
        fromGate: action.move.gateName,
      };
    case "pickup":
      return { kind: "pickup", item: action.pickup.itemSeq };
    case "announce":
      return { kind: "announce", message: action.announce.message.trim() };
    case "emanate":
      return { kind: "emanate", message: action.emanate.message.trim() };
    case "dialogue":
      return {
        kind: action.dialogue.kind,
        targetSignatureSeq: action.dialogue.targetSignatureSeq,
        message: action.dialogue.message.trim(),
      };
  }
}

/** 一次提交的请求体：动作按落账顺序。 */
export type DraftRequest = {
  actions: PlayerAction[];
};

/** 草稿 → 请求体；空草稿补 `wait`，但确认换装时不补（换装动作由服务器生成）。 */
export function toRequest(draft: TurnDraft, options: { wearChanged?: boolean } = {}): DraftRequest {
  const actions = draft.actions.filter(submitted).map(requestAction);
  return {
    actions: actions.length === 0 && options.wearChanged !== true ? [{ kind: "wait" }] : actions,
  };
}
