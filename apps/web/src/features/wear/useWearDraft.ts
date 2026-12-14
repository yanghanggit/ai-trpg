import { ApiError } from "@ai-trpg/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ApiFailure, describeApiFailure } from "../../api/describeApiError";
import type { Job } from "../turns/turnJob";
import type { DraftRequest } from "../turns/turnPlan";
import {
  abandonWearDraft as abandonWearDraftApi,
  confirmWearDraftAndWait,
  createWearDraft,
  editWearDraft,
  type WearAction,
  type WearDraftView,
  type WearPreview,
} from "./api";

/** 换装草稿的客户端状态：draft id 与最近一次预览。 */
export type WearDraftStore = {
  preview: WearPreview | null;
  changed: boolean;
  pending: boolean;
  error: ApiFailure | null;
  onDismissError: () => void;
  equip: (itemName: string) => Promise<void>;
  unequip: (itemName: string) => Promise<void>;
  /** 确认并入队等终态；成功才清草稿。 */
  confirm: (turn: DraftRequest) => Promise<Job>;
  abandon: () => Promise<void>;
};

export function useWearDraft(game: string, actor: string): WearDraftStore {
  const [draft, setDraft] = useState<WearDraftView | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiFailure | null>(null);
  const draftRef = useRef<WearDraftView | null>(null);

  const setCurrent = useCallback((next: WearDraftView | null) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const apply = useCallback(
    async (action: WearAction): Promise<void> => {
      if (game.length === 0 || actor.length === 0) {
        return;
      }
      setPending(true);
      setError(null);
      try {
        const current = draftRef.current;
        const view =
          current === null
            ? await createWearDraft(game, actor, action)
            : await editWearDraft(game, actor, current.draftId, action);
        setCurrent(view);
      } catch (caught) {
        setError(describeApiFailure(caught));
        if (caught instanceof ApiError && caught.status === 404) {
          setCurrent(null);
        }
        throw caught;
      } finally {
        setPending(false);
      }
    },
    [game, actor, setCurrent],
  );

  const equip = useCallback(
    (itemName: string) => apply({ kind: "equip", item: itemName }),
    [apply],
  );
  const unequip = useCallback(
    (itemName: string) => apply({ kind: "unequip", item: itemName }),
    [apply],
  );

  const abandon = useCallback(async () => {
    const current = draftRef.current;
    setCurrent(null);
    setError(null);
    if (current === null || game.length === 0 || actor.length === 0) {
      return;
    }
    try {
      await abandonWearDraftApi(game, actor, current.draftId);
    } catch {
      // 已经过期或删掉的草稿忽略。
    }
  }, [game, actor, setCurrent]);

  const confirm = useCallback(
    async (turn: DraftRequest): Promise<Job> => {
      const current = draftRef.current;
      if (current === null) {
        throw new Error("没有换装草稿可确认");
      }
      try {
        const job = await confirmWearDraftAndWait(game, actor, current.draftId, turn);
        setCurrent(null);
        setError(null);
        return job;
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 404) {
          setCurrent(null);
        }
        throw caught;
      }
    },
    [game, actor, setCurrent],
  );

  // 离开页面时清掉未确认的草稿。
  useEffect(() => {
    return () => {
      const current = draftRef.current;
      draftRef.current = null;
      if (current !== null && game.length > 0 && actor.length > 0) {
        void abandonWearDraftApi(game, actor, current.draftId).catch(() => undefined);
      }
    };
  }, [game, actor]);

  return {
    preview: draft?.preview ?? null,
    changed: draft?.preview.changed ?? false,
    pending,
    error,
    onDismissError: () => setError(null),
    equip,
    unequip,
    confirm,
    abandon,
  };
}
