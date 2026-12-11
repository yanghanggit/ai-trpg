import { useCallback, useState } from "react";
import {
  addIdentity as addIdentityTo,
  type DraftMove,
  type DraftPickup,
  EMPTY_DRAFT,
  planAnnounce as planAnnounceIn,
  planMove as planMoveIn,
  planPickup as planPickupIn,
  type TurnDraft,
  unplanAnnounce,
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
  const addIdentity = useCallback((target: string, name: string) => {
    setDraft((previous) => addIdentityTo(previous, target, name));
  }, []);
  const reset = useCallback(() => {
    setDraft(EMPTY_DRAFT);
  }, []);

  return { draft, planMove, planPickup, planAnnounce, addIdentity, reset };
}
