import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import type { AdvanceResult } from "./advance";
import { advanceAfterPlayer, advanceEach, createAdvancePort, needsStageOf } from "./advance";
import { passTurn, removeActionOrder } from "./api";
import { useSubmitAction } from "./useSubmitAction";

export type TurnPlay = {
  /** 上一步还没落地：键先禁着，免得连点把同一回合推两遍。 */
  pending: boolean;
  /** 只有走不下去时才说话（推不动、报错）。 */
  note: string | null;
  step: () => void;
};

/** 我在这一局里的席位：轮到自己的时候用它的名字提交，用它的舞台补推。 */
export type TurnSeat = {
  actorId: string;
  actorName: string;
  /** 此刻所在的舞台；投影还没到时为空。 */
  stage: { id: string; name: string } | null;
};

/**
 * 播放键：一按一步——把名单上能推的都推了（`line` 一个，`lanes` 每车道一个）。
 *
 * 玩家席位停手：自己那一席提交 `wait`，别人的替它记一个空回合；它不挡住别的车道。
 * 编排规则在 `@ai-trpg/api-client`，端上只注入读法与「怎么跑」。
 */
export function useTurnPlay(game: string, seat: TurnSeat): TurnPlay {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // 连点守卫放在 ref 里：state 要等下一次渲染才看得见。
  const running = useRef(false);
  const { mutateAsync: submit } = useSubmitAction(game, seat.actorName);
  /** 这一下把这一遍收尾了：按五步循环的最后一步把它删掉，下一遍重新开。 */
  const closeIfDone = useCallback(
    async (result: AdvanceResult) => {
      if (result.kind === "advanced" && result.closedOrderId !== undefined) {
        await removeActionOrder(game, result.closedOrderId);
      }
    },
    [game],
  );
  const seatActorId = seat.actorId;
  const stageId = seat.stage?.id;
  const stageName = seat.stage?.name;

  const step = useCallback(() => {
    if (running.current) {
      return;
    }
    running.current = true;
    setPending(true);
    setNote(null);

    void (async () => {
      try {
        const port = createAdvancePort(game);
        const result = await advanceEach(port);
        await closeIfDone(result);
        // 名单上停下的玩家席位：我的我自己决定，别人的记空回合。
        const waiting = result.kind === "advanced" ? (result.waiting ?? []) : [];
        for (const seatTurn of waiting) {
          if (seatTurn.actorId === seatActorId) {
            if (stageId === undefined || stageName === undefined) {
              continue;
            }
            // 我的回合：这一下是我这一回合的 wait 动作，不是一个空记录。
            const job = await submit({ kind: "wait" });
            const after = await advanceAfterPlayer(
              port,
              { id: stageId, name: stageName },
              { needsStage: needsStageOf(job) },
            );
            await closeIfDone(after);
            continue;
          }
          // 别人的席位：只记空回合，不替它编动作。
          await passTurn(game, [seatTurn.actorName]);
        }
        if (result.kind === "idle") {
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
  }, [game, queryClient, seatActorId, stageId, stageName, submit, closeIfDone]);

  return { pending, note, step };
}
