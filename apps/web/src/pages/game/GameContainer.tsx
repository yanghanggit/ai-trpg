import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { describeApiError, describeApiFailure } from "../../api/describeApiError";
import { useEnsureActionOrder } from "../../features/action-order/useActionOrder";
import { useAvailableActions } from "../../features/games/useAvailableActions";
import { useGameView } from "../../features/games/useGameView";
import { useStageRoster } from "../../features/games/useStageRoster";
import { useSubmitAction } from "../../features/turns/useSubmitAction";
import { useTurnDraft } from "../../features/turns/useTurnDraft";
import { useActiveTurnJobs } from "../../features/turns/useTurnJob";
import { useTurnPlay } from "../../features/turns/useTurnPlay";
import { useNpcFullInfo } from "../../features/viewer/useNpcFullInfo";
import { useOrderProjectionOnMap } from "../../features/viewer/useOrderProjectionOnMap";
import { useRevealNames } from "../../features/viewer/useRevealNames";
import HistoryDialog from "./history/HistoryDialog";
import StagePage from "./StagePage";
import ActionsDialog from "./sheets/ActionsDialog";

/** 进度只有阶段与一句补充；页面只负责把它们串成人话。 */
function describeProgress(job: {
  progress: { step?: string; detail?: string } | null;
  status: string;
}): string {
  return job.progress?.detail ?? job.progress?.step ?? job.status;
}

/** 顶上那条提示：播放停在哪儿，或者有回合在别处跑。两者都不抢镜。 */
function noticeOf(
  playNote: string | null,
  running: { progress: { step?: string; detail?: string } | null; status: string } | null,
): string | null {
  if (playNote !== null) {
    return playNote;
  }
  return running === null
    ? null
    : `这一局有回合在跑（${describeProgress(running)}）；结束后重读这一页可以看到结果。`;
}

/** 取数；渲染交给 `StagePage`（mock 用的也是这个页面组件）。 */
export default function GameContainer({ slug }: { slug: string }) {
  const game = useGameView(slug);
  // 顺位由客户端要：没有就开一条，卡片上的「顺序」与「轮到」都读它。
  const order = useEnsureActionOrder(slug, game.data?.game.status === "active");
  const roster = useStageRoster(slug);
  const revealNames = useRevealNames();
  const npcFullInfo = useNpcFullInfo();
  const orderProjectionOnMap = useOrderProjectionOnMap();
  const viewer = game.data?.viewer;
  const stage = game.data?.stage;
  /** 这一回合攒下的整份草稿：移动、称呼都在同一份里，按一下圆键一次交出去。 */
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
      // 这一身换装还欠一次外观：这一回合只能空过（与服务端同一扇门）。
      mode: viewer?.appearanceStale === true ? "wearOnly" : "free",
      // 这一回合交出去了：草稿清零，下一次从空账开始。
      onSubmitted: draftStore.reset,
    },
  );
  // 换装是编辑：落账但不烧回合；外观等「更新外观」那一次回合重算。
  const actor = game.data?.viewer.name ?? "";
  const wear = useSubmitAction(slug, actor);
  // 「动作」浮窗读的那份清单：随穿戴变化，单独一个 query。
  const actions = useAvailableActions(slug, game.data?.viewer.name ?? "");
  // 换装的门禁读引擎那份清单：没声明换装的角色不该拖得动。
  // 清单还没到（或读失败）时不设这道门——仍可提交，被拒时服务端那句落在原地。
  const wearAllowed =
    actions.data === undefined
      ? undefined
      : {
          equip: actions.data.some((action) => action.kind === "equip"),
          unequip: actions.data.some((action) => action.kind === "unequip"),
        };
  // 有人（或刷新前的自己）正在推这一局：页面先给出事实，别让人对着旧投影干等。
  const activeJobs = useActiveTurnJobs(slug);
  const running = activeJobs.data?.[0] ?? null;

  // 回合在别处跑完：整片重读，可用动作的候选也跟着变。
  const queryClient = useQueryClient();
  const wasRunning = useRef(false);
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

  const notice = noticeOf(play.note, running);

  return (
    <StagePage
      view={game.data}
      order={order.data ?? null}
      play={{ pending: play.pending, onStep: play.step }}
      renderHistory={({ slug: gameSlug, onClose }) => (
        <HistoryDialog slug={gameSlug} onClose={onClose} />
      )}
      equipment={{
        pending: wear.isPending,
        error: wear.isError ? describeApiFailure(wear.error) : null,
        // 收掉提示：错误挂在 mutation 上，页面只能请外层清。
        onDismissError: () => wear.reset(),
        allowed: wearAllowed,
        // 一次编辑一次提交：落账是真的，界面等真结果。
        onEquip: async (itemName) => {
          await wear.mutateAsync({ actions: [{ kind: "equip", item: itemName }] });
        },
        onUnequip: async (itemName) => {
          await wear.mutateAsync({ actions: [{ kind: "unequip", item: itemName }] });
        },
      }}
      actions={actions.data}
      renderActions={({ onClose }) => (
        <ActionsDialog
          actions={actions.data}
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
      addIdentity={draftStore.addIdentity}
      roster={roster.data}
      revealNames={revealNames}
      npcFullInfo={npcFullInfo}
      showOrderProjectionOnMap={orderProjectionOnMap}
      discardDraft={draftStore.reset}
      notice={notice === null ? undefined : <p className="muted">{notice}</p>}
    />
  );
}
