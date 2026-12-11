import { useCallback, useState } from "react";
import {
  addIdentity as addIdentityTo,
  type DialogueKind,
  type DraftDialogue,
  type DraftMove,
  type DraftPickup,
  EMPTY_DRAFT,
  planAnnounce as planAnnounceIn,
  planDialogue as planDialogueIn,
  planMove as planMoveIn,
  planPickup as planPickupIn,
  retargetDialogues as retargetDialoguesIn,
  type TurnDraft,
  unplanAnnounce,
  unplanDialogue as unplanDialogueIn,
  unplanDialoguesAt as unplanDialoguesAtIn,
  unplanMove,
  unplanPickup,
} from "./turnDraft";

/** 容器手里那一份草稿：攒、收回、清空。成功提交才清空，被拒则原样留着。 */
export type TurnDraftStore = {
  draft: TurnDraft;
  /** 拖进卡槽写一趟，拖到空地收回。 */
  planMove: (move: DraftMove | null) => void;
  /** 拾起拖到锚点道具上写一条，`null` 是撤回。 */
  planPickup: (pickup: DraftPickup | null) => void;
  /** 放下或改写那一句；`null` 是撤回。 */
  planAnnounce: (message: string | null) => void;
  /** 放下或改写一条对话（同一种只有一格，整条替换）。 */
  planDialogue: (dialogue: DraftDialogue) => void;
  /** 撤一条对话。 */
  unplanDialogue: (kind: DialogueKind) => void;
  /** 那个人身上那一摞整组换目标。 */
  retargetDialogues: (from: string, to: string) => void;
  /** 那个人身上那一摞整组撤回。 */
  unplanDialoguesAt: (target: string) => void;
  /** 记下或覆盖一个人的称呼。 */
  addIdentity: (target: string, name: string) => void;
  /** 清空这一份草稿：提交成功，或按「复位」放弃，都走它。 */
  reset: () => void;
};

export function useTurnDraft(): TurnDraftStore {
  const [draft, setDraft] = useState<TurnDraft>(EMPTY_DRAFT);

  const planMove = useCallback((move: DraftMove | null) => {
    setDraft((previous) => (move === null ? unplanMove(previous) : planMoveIn(previous, move)));
  }, []);
  const planPickup = useCallback((pickup: DraftPickup | null) => {
    setDraft((previous) =>
      pickup === null ? unplanPickup(previous) : planPickupIn(previous, pickup),
    );
  }, []);
  const planAnnounce = useCallback((message: string | null) => {
    setDraft((previous) =>
      message === null ? unplanAnnounce(previous) : planAnnounceIn(previous, message),
    );
  }, []);
  const planDialogue = useCallback((dialogue: DraftDialogue) => {
    setDraft((previous) => planDialogueIn(previous, dialogue));
  }, []);
  const unplanDialogue = useCallback((kind: DialogueKind) => {
    setDraft((previous) => unplanDialogueIn(previous, kind));
  }, []);
  const retargetDialogues = useCallback((from: string, to: string) => {
    setDraft((previous) => retargetDialoguesIn(previous, from, to));
  }, []);
  const unplanDialoguesAt = useCallback((target: string) => {
    setDraft((previous) => unplanDialoguesAtIn(previous, target));
  }, []);
  const addIdentity = useCallback((target: string, name: string) => {
    setDraft((previous) => addIdentityTo(previous, target, name));
  }, []);
  const reset = useCallback(() => {
    setDraft(EMPTY_DRAFT);
  }, []);

  return {
    draft,
    planMove,
    planPickup,
    planAnnounce,
    planDialogue,
    unplanDialogue,
    retargetDialogues,
    unplanDialoguesAt,
    addIdentity,
    reset,
  };
}
