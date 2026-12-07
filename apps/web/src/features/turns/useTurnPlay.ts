import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import type { AdvanceResult } from "./advance";
import {
  advanceAfterPlayer,
  advanceEach,
  createAdvancePort,
  expressStageOf,
  needsStageOf,
  stageOfActor,
} from "./advance";
import { removeActionOrder } from "./api";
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
 * 玩家席位停手：自己那一席提交攒下的那一趟（门）或 `wait`；名单上出现别的玩家席位就报错。
 * 编排规则在 `@ai-trpg/api-client`，端上只注入读法与「怎么跑」。
 *
 * 攒下的认知（改名）跟着自己那一回合一起走：它不占动作名额，所以同一份计划能装两样；
 * 换装编辑则相反，服务端不允许编辑与认知同车。
 */
export type PlannedTurn = {
  /** 这一回合要记下的称呼；顺序即落笔顺序。 */
  names: readonly { target: string; name: string }[];
  /** 这一回合要走的那扇门；没有就是空过。 */
  move?: { stageId: string } | null;
  /** 已经跟着回合交出去了：外层把计划清掉。 */
  onSubmitted?: () => void;
};
export function useTurnPlay(game: string, seat: TurnSeat, cognition?: PlannedTurn): TurnPlay {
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
  const planned = cognition?.names ?? [];
  /** 这一趟要推开的门：有它就是一步真实的移动，没有才是空过。 */
  const moveTo = cognition?.move?.stageId ?? null;
  const onSubmitted = cognition?.onSubmitted;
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
        // 名单上停下的玩家席位只该有我的那一席。
        const waiting = result.kind === "advanced" ? (result.waiting ?? []) : [];
        const foreign = waiting.filter((seatTurn) => seatTurn.actorId !== seatActorId);
        if (foreign.length > 0) {
          // 别人的席位不由本端决定：报错，不勾格子。
          throw new Error(
            `名单上出现了不由本端决定的玩家席位：${foreign
              .map((seatTurn) => seatTurn.actorName)
              .join("、")}`,
          );
        }
        // 我的那一席：攒了门就是一步真实的移动，没攒才是 `wait`（它也不是空记录）。
        // 攒下的认知跟着同一个回合走：它不占动作名额，两样能同车。
        if (waiting.length > 0 && stageId !== undefined && stageName !== undefined) {
          const job = await submit({
            action: moveTo === null ? { kind: "wait" } : { kind: "move", to: moveTo },
            ...(planned.length === 0 ? {} : { identities: [...planned] }),
          });
          onSubmitted?.();
          // 走完人就换屋子了：接着要推的是**走到的那一间**，不是动手时那一间。
          const now = stageOfActor(await port.readStageMap(), seatActorId);
          const after = await advanceAfterPlayer(
            port,
            now === undefined ? { id: stageId, name: stageName } : { id: now.id, name: now.name },
            { needsStage: needsStageOf(job), expressStage: expressStageOf(job) },
          );
          await closeIfDone(after);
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
  }, [
    game,
    queryClient,
    seatActorId,
    stageId,
    stageName,
    submit,
    closeIfDone,
    planned,
    moveTo,
    onSubmitted,
  ]);

  return { pending, note, step };
}
