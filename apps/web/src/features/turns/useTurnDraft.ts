import { useCallback, useState } from "react";
import {
  addCognition as addCognitionTo,
  type DraftMove,
  EMPTY_DRAFT,
  planMove as planMoveIn,
  type TurnDraft,
  unplanMove,
} from "./turnDraft";

/** 容器手里那一份草稿：攒、收回、清空。成功提交才清空，被拒则原样留着。 */
export type TurnDraftStore = {
  draft: TurnDraft;
  /** 拖进卡槽写一趟，拖到空地收回。 */
  planMove: (move: DraftMove | null) => void;
  /** 记下或覆盖一个人的称呼。 */
  addCognition: (target: string, name: string) => void;
  /** 清空这一份草稿：提交成功，或按「复位」放弃，都走它。 */
  reset: () => void;
};

export function useTurnDraft(): TurnDraftStore {
  const [draft, setDraft] = useState<TurnDraft>(EMPTY_DRAFT);

  const planMove = useCallback((move: DraftMove | null) => {
    setDraft((previous) => (move === null ? unplanMove(previous) : planMoveIn(previous, move)));
  }, []);
  const addCognition = useCallback((target: string, name: string) => {
    setDraft((previous) => addCognitionTo(previous, target, name));
  }, []);
  const reset = useCallback(() => {
    setDraft(EMPTY_DRAFT);
  }, []);

  return { draft, planMove, addCognition, reset };
}
