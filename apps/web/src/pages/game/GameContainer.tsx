import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { type ApiFailure, describeApiError, describeApiFailure } from "../../api/describeApiError";
import { useEnsureActionOrder } from "../../features/action-order/useActionOrder";
import { submitIdentityCognition } from "../../features/cognition/api";
import { useGameEventFeed } from "../../features/events/useGameEventFeed";
import { useAvailableActions } from "../../features/games/useAvailableActions";
import { useGameView } from "../../features/games/useGameView";
import { useStageRoster } from "../../features/games/useStageRoster";
import { useTurnDraft } from "../../features/turns/useTurnDraft";
import { useActiveTurnJobs } from "../../features/turns/useTurnJob";
import { useTurnPlay } from "../../features/turns/useTurnPlay";
import { useNpcFullInfo } from "../../features/viewer/useNpcFullInfo";
import { useOrderProjectionOnMap } from "../../features/viewer/useOrderProjectionOnMap";
import { useRevealNames } from "../../features/viewer/useRevealNames";
import { useRevealStageNames } from "../../features/viewer/useRevealStageNames";
import { useWearDraft } from "../../features/wear/useWearDraft";
import HistoryDialog from "./history/HistoryDialog";
import SavesContainer from "./SavesContainer";
import { StageNoticeLines } from "./StageChrome";
import StagePage from "./StagePage";
import ActionsDialog from "./sheets/ActionsDialog";
import TurnRunningDialog from "./TurnRunningDialog";

const STEP_LABELS: Record<string, string> = {
  planning: "规划中",
  applying: "落账中",
  finalizing: "收尾中",
};

/** 进度只有阶段与一句补充；缺省按作业状态说一句中文。 */
function describeProgress(job: {
  progress: { step?: string; detail?: string } | null;
  status: string;
}): string {
  if (job.progress?.detail !== undefined && job.progress.detail !== "") {
    return job.progress.detail;
  }
  const step = job.progress?.step;
  if (step !== undefined && step !== "") {
    return STEP_LABELS[step] ?? step;
  }
  return job.status === "pending" ? "排队中" : "处理中";
}

/** 取数；渲染交给 `StagePage`（mock 用的也是这个页面组件）。 */
export default function GameContainer({ slug }: { slug: string }) {
  const game = useGameView(slug);
  // 顺位由客户端要：没有就开一条，卡片上的「顺序」与「轮到」都读它。
  const order = useEnsureActionOrder(slug, game.data?.game.status === "active");
  const roster = useStageRoster(slug);
  const revealNames = useRevealNames();
  const revealStageNames = useRevealStageNames();
  const npcFullInfo = useNpcFullInfo();
  const orderProjectionOnMap = useOrderProjectionOnMap();
  const viewer = game.data?.viewer;
  const stage = game.data?.stage;
  /** 推进后的新事件：按游标增量补拉，弹窗与记录共用同一份事件流。 */
  const eventFeed = useGameEventFeed(slug, game.data?.messageCursor);
  /** 换装草稿：穿脱打服务器草稿拿预览，确认时与回合草稿一起交出去。 */
  const wearDraft = useWearDraft(slug, viewer?.name ?? "");
  /** 这一回合攒下的整份草稿：按一下圆键一次交出去。 */
  const draftStore = useTurnDraft();
  const play = useTurnPlay(
    slug,
    {
      actorId: viewer?.actorId ?? "",
      actorName: viewer?.name ?? "",
      stage: stage === undefined ? null : { id: stage.id, name: stage.name },
    },
    {
      draft: draftStore.draft,
      wearChanged: wearDraft.changed,
      submitWear: wearDraft.confirm,
      // 这一回合交出去了：草稿清零，没确认的换装草稿也放掉，下一次从空账开始。
      onSubmitted: () => {
        draftStore.reset();
        void wearDraft.abandon();
      },
    },
  );
  // 「动作」浮窗读的那份清单：随穿戴变化，单独一个 query。
  const actions = useAvailableActions(slug, game.data?.viewer.name ?? "");
  // 有人（或刷新前的自己）正在推这一局：页面先给出事实，别让人对着旧投影干等。
  const activeJobs = useActiveTurnJobs(slug);
  const running = activeJobs.data?.[0] ?? null;
  const turnRunning = play.pending || running !== null;

  // 回合在别处跑完：整片重读，可用动作的候选也跟着变。
  const queryClient = useQueryClient();
  const wasRunning = useRef(false);
  const [cognitionFailure, setCognitionFailure] = useState<ApiFailure | null>(null);
  useEffect(() => {
    if (running !== null) {
      wasRunning.current = true;
      return;
    }
    if (wasRunning.current) {
      wasRunning.current = false;
      void queryClient.invalidateQueries({ queryKey: ["games", slug] });
    }
  }, [running, queryClient, slug]);

  if (game.isPending) {
    return (
      <main className="launch">
        <div className="launch__inner">
          <p className="muted">读取中…</p>
        </div>
      </main>
    );
  }

  if (game.isError) {
    return (
      <main className="launch">
        <div className="launch__inner">
          <p className="form-error" role="alert">
            {describeApiError(game.error)}
          </p>
        </div>
      </main>
    );
  }

  // 草稿预览只替换自己的面板与可用动作。
  const preview = wearDraft.preview;
  const view =
    preview === null
      ? game.data
      : {
          ...game.data,
          viewer: {
            ...game.data.viewer,
            items: preview.items,
            equipmentSlots: preview.equipmentSlots,
            stats: preview.stats,
            finals: preview.finals,
            // 命中历史外观快照时顺手预览那段文本；没命中仍显示真实外观。
            ...(preview.appearance === null ? {} : { appearance: preview.appearance }),
          },
        };
  // 动作清单随草稿穿戴变化（例如武器换上/脱下决定挥击在不在）。
  const actionList = preview?.actions ?? actions.data;
  // 换装的门禁读引擎那份清单：没声明换装的角色不该拖得动。
  // 清单还没到（或读失败）时不设这道门——仍可提交，被拒时服务端那句落在原地。
  const wearAllowed =
    actionList === undefined
      ? undefined
      : {
          equip: actionList.some((action) => action.kind === "equip"),
          unequip: actionList.some((action) => action.kind === "unequip"),
        };
  const notice =
    play.notices.length === 0 && cognitionFailure === null ? undefined : (
      <>
        <StageNoticeLines items={play.notices} onDismiss={play.dismissNotice} />
        {cognitionFailure === null ? null : (
          <StageNoticeLines
            items={[{ tone: cognitionFailure.kind, message: cognitionFailure.message }]}
            onDismiss={() => setCognitionFailure(null)}
          />
        )}
      </>
    );

  async function addIdentity(targetSignatureSeq: number, name: string) {
    if (viewer === undefined) {
      return;
    }
    setCognitionFailure(null);
    try {
      await submitIdentityCognition(slug, viewer.name, targetSignatureSeq, name);
      await queryClient.invalidateQueries({ queryKey: ["games", slug] });
    } catch (error) {
      setCognitionFailure(describeApiFailure(error));
    }
  }

  return (
    <>
      <StagePage
        view={view}
        order={order.data ?? null}
        play={{ pending: play.pending, onStep: play.step }}
        renderHistory={({ slug: gameSlug, onClose }) => (
          <HistoryDialog
            slug={gameSlug}
            view={view}
            roster={roster.data}
            revealNames={revealNames}
            revealStageNames={revealStageNames}
            onClose={onClose}
          />
        )}
        renderSaves={({ onClose }) => (
          <SavesContainer slug={slug} gameName={view.game.name} onClose={onClose} />
        )}
        equipment={{
          pending: wearDraft.pending,
          changed: wearDraft.changed,
          error: wearDraft.error,
          onDismissError: wearDraft.onDismissError,
          allowed: wearAllowed,
          // 一次点击一条草稿命令：服务器算完预览再回来，界面等真结果。
          onEquip: async (itemName) => {
            await wearDraft.equip(itemName);
          },
          onUnequip: async (itemName) => {
            await wearDraft.unequip(itemName);
          },
        }}
        actions={actionList}
        renderActions={({ onClose }) => (
          <ActionsDialog
            actions={actionList}
            loading={actions.isPending}
            error={actions.isError ? describeApiError(actions.error) : null}
            onClose={onClose}
          />
        )}
        draft={draftStore.draft}
        planMove={draftStore.planMove}
        planPickup={draftStore.planPickup}
        planAnnounce={draftStore.planAnnounce}
        dialogues={{
          plan: draftStore.planDialogue,
          unplan: draftStore.unplanDialogue,
          retarget: draftStore.retargetDialogues,
          unplanAt: draftStore.unplanDialoguesAt,
        }}
        addIdentity={(target, name) => void addIdentity(target, name)}
        roster={roster.data}
        revealNames={revealNames}
        revealStageNames={revealStageNames}
        npcFullInfo={npcFullInfo}
        showOrderProjectionOnMap={orderProjectionOnMap}
        events={eventFeed}
        eventsSuspended={turnRunning}
        discardDraft={() => {
          draftStore.reset();
          void wearDraft.abandon();
        }}
        notice={notice}
      />
      {turnRunning ? (
        <TurnRunningDialog progress={running === null ? "处理中" : describeProgress(running)} />
      ) : null}
    </>
  );
}
