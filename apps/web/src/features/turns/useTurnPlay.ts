import {
  type Job,
  JobFailure,
  type JobNotice,
  jobFailureNotice,
  jobNoticesOf,
} from "@ai-trpg/api-client/job";
import type { AdvanceResult } from "@ai-trpg/api-client/orchestration";
import {
  advanceAfterPlayer,
  advanceEach,
  expressStageOf,
  needsStageOf,
  stageOfActor,
} from "@ai-trpg/api-client/orchestration";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { describeApiFailure } from "../../api/describeApiError";
import { createAdvancePort } from "./advance";
import { fetchActiveTurnJobs, removeActionOrder } from "./api";
import { EMPTY_DRAFT, type TurnDraft } from "./turnDraft";
import { type DraftRequest, toRequest } from "./turnPlan";
import { useSubmitAction } from "./useSubmitAction";

export type TurnNotice =
  | JobNotice
  | {
      tone: "info";
      message: string;
      retryable: false;
    };

export type TurnPlay = {
  /** 上一步还没落地：键先禁着，免得连点把同一回合推两遍。 */
  pending: boolean;
  /** 顶部提示：失败、落账后缺口，或者推不动的说明。 */
  notices: TurnNotice[];
  /** 收掉一条提示；是否允许由页面按类别判。 */
  dismissNotice: (index: number) => void;
  step: () => void;
};

function infoNotice(message: string): TurnNotice {
  return { tone: "info", message, retryable: false };
}

/** 等附带的收尾作业（如尸体收尾）也到终态。 */
async function waitForActiveJobs(game: string): Promise<void> {
  try {
    while ((await fetchActiveTurnJobs(game)).length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  } catch {
    // 读不到时交给页面轮询继续观察。
  }
}

function noticeOfError(error: unknown): TurnNotice {
  if (error instanceof JobFailure) {
    return jobFailureNotice(error.code, error.message);
  }
  const failure = describeApiFailure(error);
  return failure.kind === "rejected"
    ? { tone: "rejected", message: failure.message, retryable: false }
    : { tone: "unavailable", message: failure.message, retryable: true };
}

/** 本端在这一局控制的角色。 */
export type ControlledActor = {
  actorId: string;
  actorName: string;
  /** 此刻所在的舞台；投影还没到时为空。 */
  stage: { id: string; name: string } | null;
};

/**
 * 播放键：一按一步——把名单上能推的都推了（`line` 一个，`lanes` 每车道一个）。
 *
 * 玩家控制的角色停手：自己控制的那一位提交攒下的整份草稿（`toRequest`），名单上
 * 出现别的玩家控制的角色就报错。编排规则在 `@ai-trpg/api-client`，端上只注入读法与「怎么跑」。
 */
export type PlannedTurn = {
  /** 这一回合攒下的动作。 */
  draft: TurnDraft;
  /** 换装草稿有净变化时走确认路径。 */
  wearChanged?: boolean;
  /** 确认换装草稿并等终态。 */
  submitWear?: (turn: DraftRequest) => Promise<Job>;
  /** 已经跟着回合交出去了：外层把草稿清掉。 */
  onSubmitted?: () => void;
};
export function useTurnPlay(
  game: string,
  controlled: ControlledActor,
  plan?: PlannedTurn,
): TurnPlay {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [notices, setNotices] = useState<TurnNotice[]>([]);
  // 连点守卫放在 ref 里：state 要等下一次渲染才看得见。
  const running = useRef(false);
  const { mutateAsync: submit } = useSubmitAction(game, controlled.actorName);
  /** 这一下把这一遍收尾了：按五步循环的最后一步把它删掉，下一遍重新开。 */
  const closeIfDone = useCallback(
    async (result: AdvanceResult) => {
      if (result.kind === "advanced" && result.closedOrderId !== undefined) {
        await removeActionOrder(game, result.closedOrderId);
      }
    },
    [game],
  );
  const draft = plan?.draft;
  const wearChanged = plan?.wearChanged === true;
  const submitWear = plan?.submitWear;
  const onSubmitted = plan?.onSubmitted;
  const controlledActorId = controlled.actorId;
  const stageId = controlled.stage?.id;
  const stageName = controlled.stage?.name;

  const dismissNotice = useCallback((index: number) => {
    setNotices((previous) => previous.filter((_, at) => at !== index));
  }, []);

  const step = useCallback(() => {
    if (running.current) {
      return;
    }
    running.current = true;
    setPending(true);
    setNotices([]);

    void (async () => {
      const collected: TurnNotice[] = [];
      try {
        const port = createAdvancePort(game);
        const result = await advanceEach(port);
        if (result.kind === "advanced" && result.notices !== undefined) {
          collected.push(...result.notices);
        }
        await closeIfDone(result);
        // 停下的玩家控制角色只该有本端这一位。
        const waiting = result.kind === "advanced" ? (result.waiting ?? []) : [];
        const foreign = waiting.filter((waitingTurn) => waitingTurn.actorId !== controlledActorId);
        if (foreign.length > 0) {
          // 别人的角色不由本端决定：报错，不勾格子。
          throw new Error(
            `名单上出现了不由本端控制的角色：${foreign
              .map((waitingTurn) => waitingTurn.actorName)
              .join("、")}`,
          );
        }
        // 自己控制的那一位：交出去的是草稿的动作。
        if (waiting.length > 0 && stageId !== undefined && stageName !== undefined) {
          const request = toRequest(draft ?? EMPTY_DRAFT, { wearChanged });
          const job =
            wearChanged && submitWear !== undefined
              ? await submitWear(request)
              : await submit(request);
          collected.push(...jobNoticesOf(job));
          onSubmitted?.();
          // 走完人就换屋子了：接着要推的是**走到的那一间**，不是动手时那一间。
          const now = stageOfActor(await port.readStageMap(), controlledActorId);
          const after = await advanceAfterPlayer(
            port,
            now === undefined ? { id: stageId, name: stageName } : { id: now.id, name: now.name },
            { needsStage: needsStageOf(job), expressStage: expressStageOf(job) },
          );
          if (after.kind === "advanced" && after.notices !== undefined) {
            collected.push(...after.notices);
          }
          await closeIfDone(after);
        }
        if (result.kind === "idle") {
          collected.push(infoNotice(result.reason));
        } else if (result.kind === "no-order") {
          collected.push(infoNotice("这一局还没有顺位"));
        }
        await waitForActiveJobs(game);
        // 这一步改过世界：别人的动作会改我的候选，所以整片重读。
        await queryClient.invalidateQueries({ queryKey: ["games", game] });
      } catch (error) {
        collected.push(noticeOfError(error));
      } finally {
        setNotices(collected);
        running.current = false;
        setPending(false);
      }
    })();
  }, [
    game,
    queryClient,
    controlledActorId,
    stageId,
    stageName,
    submit,
    closeIfDone,
    draft,
    wearChanged,
    submitWear,
    onSubmitted,
  ]);

  return { pending, notices, dismissNotice, step };
}
