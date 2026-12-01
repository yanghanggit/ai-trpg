import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import { advanceOnce, createAdvancePort } from "./advance";
import { passTurn } from "./api";

export type TurnPlay = {
  /** 上一步还没落地：键先禁着，免得连点把同一回合推两遍。 */
  pending: boolean;
  /** 只有走不下去时才说话（推不动、报错）。 */
  note: string | null;
  step: () => void;
};

/**
 * 播放键：按一下走一个人。
 *
 * 一按一个回合，不是循环——循环会把「谁动了」糊成一片，也不给人插话的机会。
 * 轮到玩家时按这一下就是**空过**：这个键的语义是「往下走一步」，
 * 想自己拿主意就不按它，直接开动作面板。编排规则在 `@ai-trpg/api-client`。
 */
export function useTurnPlay(game: string): TurnPlay {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // 连点守卫放在 ref 里：state 要等下一次渲染才看得见。
  const running = useRef(false);

  const step = useCallback(() => {
    if (running.current) {
      return;
    }
    running.current = true;
    setPending(true);
    setNote(null);

    void (async () => {
      try {
        const result = await advanceOnce(createAdvancePort(game));
        if (result.kind === "player") {
          // 轮到玩家：这一下就是空过这一回合，不是停下来等人。
          await passTurn(game, [result.actorName]);
        } else if (result.kind === "idle") {
          setNote(result.reason);
        } else if (result.kind === "no-order") {
          setNote("这一局还没有顺位");
        }
        // 这一步改过世界：投影与顺位都要重读，卡片上的顺序与「轮到」才跟得上。
        await queryClient.invalidateQueries({ queryKey: ["games", game, "view"] });
        await queryClient.invalidateQueries({ queryKey: ["games", game, "action-order"] });
      } catch (error) {
        setNote(describeApiError(error));
      } finally {
        running.current = false;
        setPending(false);
      }
    })();
  }, [game, queryClient]);

  return { pending, note, step };
}
