import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import { advanceOnce, createAdvancePort } from "./advance";

/** 播放键：编排到玩家席位就停手，把这一回合留给动作表单。 */
export type PlayState = "idle" | "playing";

export type TurnPlay = {
  state: PlayState;
  /** 停在哪儿、为什么停；null 表示还没按过。 */
  note: string | null;
  toggle: () => void;
};

/** 每一步之间的间隔：一口气推完整条顺位，画面会跟丢。 */
const STEP_INTERVAL_MS = 400;

/**
 * 自动推进这一局：一个 actor 一回合，直到轮到玩家。
 *
 * 编排规则全在 `@ai-trpg/api-client`（`advanceOnce`），这里只负责循环与停止条件：
 * 遇到玩家席位、没有顺位、顺位推不动，或者用户再按一次，就停下来。
 * 停下来不是空回合——不替玩家记 pass，否则人一离开键盘就被推进队尾。
 */
export function useTurnPlay(game: string): TurnPlay {
  const queryClient = useQueryClient();
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // 循环的开关放在 ref 里：state 要等下一次渲染才看得见，停下来不该等渲染。
  const running = useRef(false);

  // 页面走了就别再推了：留一个没有观众的循环只会白烧模型。
  useEffect(
    () => () => {
      running.current = false;
    },
    [],
  );

  const toggle = useCallback(() => {
    if (running.current) {
      running.current = false;
      setPlaying(false);
      return;
    }

    running.current = true;
    setPlaying(true);
    setNote(null);

    void (async () => {
      const port = createAdvancePort(game);
      try {
        while (running.current) {
          const result = await advanceOnce(port);
          if (result.kind === "player") {
            setNote(`轮到 ${result.actorName}`);
            break;
          }
          if (result.kind === "idle") {
            setNote(result.reason);
            break;
          }
          if (result.kind === "no-order") {
            setNote("这一局还没有顺位");
            break;
          }
          // 每一步都改过世界：投影与顺位都要重读，卡片上的顺序与「轮到」才跟得上。
          await queryClient.invalidateQueries({ queryKey: ["games", game, "view"] });
          await queryClient.invalidateQueries({ queryKey: ["games", game, "action-order"] });
          await new Promise((resolve) => setTimeout(resolve, STEP_INTERVAL_MS));
        }
      } catch (error) {
        setNote(describeApiError(error));
      } finally {
        running.current = false;
        setPlaying(false);
      }
    })();
  }, [game, queryClient]);

  return { state: playing ? "playing" : "idle", note, toggle };
}
