import { useCallback, useState } from "react";
import {
  type DialogueKind,
  type DraftDialogue,
  type DraftMove,
  type DraftPickup,
  EMPTY_DRAFT,
  planAnnounce as planAnnounceIn,
  planDialogue as planDialogueIn,
  planEmanate as planEmanateIn,
  planMove as planMoveIn,
  planPickup as planPickupIn,
  retargetDialogues as retargetDialoguesIn,
  type TurnDraft,
  unplanAnnounce,
  unplanDialogue as unplanDialogueIn,
  unplanDialoguesAt as unplanDialoguesAtIn,
  unplanEmanate,
  unplanMove,
  unplanPickup,
} from "./turnDraft";

/** 容器手里那一份草稿：攒、收回、清空。成功提交才清空，被拒则原样留着。 */
export type TurnDraftStore = {
  draft: TurnDraft;
  /** 拖进卡槽写一趟，拖到空地收回。 */
  planMove: (move: DraftMove | null) => void;
  /** 拾起拖到区域或通路里的道具上写一条，`null` 是撤回。 */
  planPickup: (pickup: DraftPickup | null) => void;
  /** 放下或改写那一句；`null` 是撤回。 */
  planAnnounce: (message: string | null) => void;
  /** 放下或改写那一次发出；`null` 是撤回。 */
  planEmanate: (message: string | null) => void;
  /** 放下或改写一条对话（同一种只有一格，整条替换）。 */
  planDialogue: (dialogue: DraftDialogue) => void;
  /** 撤一条对话。 */
  unplanDialogue: (kind: DialogueKind) => void;
  /** 那个人身上那一摞整组换目标。 */
  retargetDialogues: (from: number, to: number) => void;
  /** 那个人身上那一摞整组撤回。 */
  unplanDialoguesAt: (targetSignatureSeq: number) => void;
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
  const planEmanate = useCallback((message: string | null) => {
    setDraft((previous) =>
      message === null ? unplanEmanate(previous) : planEmanateIn(previous, message),
    );
  }, []);
  const planDialogue = useCallback((dialogue: DraftDialogue) => {
    setDraft((previous) => planDialogueIn(previous, dialogue));
  }, []);
  const unplanDialogue = useCallback((kind: DialogueKind) => {
    setDraft((previous) => unplanDialogueIn(previous, kind));
  }, []);
  const retargetDialogues = useCallback((from: number, to: number) => {
    setDraft((previous) => retargetDialoguesIn(previous, from, to));
  }, []);
  const unplanDialoguesAt = useCallback((targetSignatureSeq: number) => {
    setDraft((previous) => unplanDialoguesAtIn(previous, targetSignatureSeq));
  }, []);
  const reset = useCallback(() => {
    setDraft(EMPTY_DRAFT);
  }, []);

  return {
    draft,
    planMove,
    planPickup,
    planAnnounce,
    planEmanate,
    planDialogue,
    unplanDialogue,
    retargetDialogues,
    unplanDialoguesAt,
    reset,
  };
}
