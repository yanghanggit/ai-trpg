import { useMemo, useState } from "react";
import { buildEventContext } from "../../features/events/eventContext";
import { displayActorName, labeledActorName, selfLabelOf } from "../../features/games/actorName";
import type { GameSnapshotSummary } from "../../features/games/useGameSnapshots";
import {
  plannedAnnounceOf,
  plannedDialoguesOf,
  plannedEmanateOf,
  plannedMoveOf,
  plannedPickupOf,
} from "../../features/turns/turnDraft";
import { useTurnDraft } from "../../features/turns/useTurnDraft";
import { useNpcFullInfo } from "../../features/viewer/useNpcFullInfo";
import { useRevealNames } from "../../features/viewer/useRevealNames";
import { useRevealStageNames } from "../../features/viewer/useRevealStageNames";
import { useTurnOrderProjectionOnMap } from "../../features/viewer/useTurnOrderProjectionOnMap";
import HistoryDrawer from "../../pages/game/history/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import ActionsDialog from "../../pages/game/sheets/ActionsDialog";
import SaveDialog from "../../pages/game/sheets/SaveDialog";
import TurnRunningDialog from "../../pages/game/TurnRunningDialog";
import { defineMockPage } from "../defineMockPage";
import { bareActions, gameActions } from "../fixtures/actions";
import { type BellMonasteryState, bellMonasteryFixtures } from "../fixtures/bellMonastery";
import { type InnState, innFixtures } from "../fixtures/brokenBridgeInn";
import { type CrowGraveState, crowGraveFixtures } from "../fixtures/crowGrave";
import {
  gameBareAppearances,
  gameDressedAppearances,
  gameHistories,
  gameRounds,
  gameVariants,
} from "../fixtures/game";
import { stageRosterOf } from "../fixtures/stageRosters";
import { gameTurnEvents } from "../fixtures/turnEvents";
import {
  actionsOf,
  advanceTurn,
  appendEvents,
  commitWear,
  editWearItems,
  finalsOf,
  type MockActionLists,
  type MockAppearances,
  type MockEventInput,
  type MockGameData,
  type MockMoveResolver,
  moveTargetOf,
  pickupItem,
  recognize,
  type WearDraftAction,
  waitMockJob,
  wearChanged,
} from "./mockGame";

const INITIAL_SAVES: GameSnapshotSummary[] = [
  { snapshotId: "20260412T093000Z", createdAt: "2026-04-12T09:30:00.000Z" },
  { snapshotId: "20260412T081500Z", createdAt: "2026-04-12T08:15:00.000Z" },
];

/** 局内页的 mock 版：数据由 fixture 给，换装与播放都只换一份快照（`./mockGame`）。 */
function MockStage({
  data,
  actions,
  appearances,
  roster,
  moveTo,
  turnEvents,
}: {
  data: MockGameData;
  actions: MockActionLists;
  appearances: MockAppearances;
  /** 这一屏所在舞台的名单：调试开关读它写真名。 */
  roster: ReturnType<typeof stageRosterOf>;
  /** 走一趟跳到哪一屏：mock 没有真正的世界，只能由页面给一条显式的边。 */
  moveTo: MockMoveResolver;
  turnEvents: Readonly<Record<string, readonly MockEventInput[]>>;
}) {
  const [session, setSession] = useState(data);
  const [eventBaseline, setEventBaseline] = useState(data.view.messageCursor);
  const [pending, setPending] = useState(false);
  const [jobNote, setJobNote] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<GameSnapshotSummary[]>(INITIAL_SAVES);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  /** 换装草稿；确认才落进快照。 */
  const [draftItems, setDraftItems] = useState<MockGameData["view"]["viewer"]["items"] | null>(
    null,
  );
  /** 这一回合攒下的整份草稿：与正式端同一个 hook、同一套读数。 */
  const draftStore = useTurnDraft();
  const baseItems = session.view.viewer.items;
  const previewItems = draftItems ?? baseItems;
  const wearIsChanged = draftItems !== null && wearChanged(baseItems, draftItems);
  const previewView = useMemo(() => {
    if (draftItems === null) {
      return session.view;
    }
    const finals = finalsOf(draftItems, session.view.viewer.stats);
    return {
      ...session.view,
      viewer: { ...session.view.viewer, items: [...draftItems], finals },
      stage: {
        ...session.view.stage,
        actors: session.view.stage.actors.map((actor) =>
          actor.self
            ? { ...actor, sheet: { ...actor.sheet, items: [...draftItems], finals } }
            : actor,
        ),
      },
    };
  }, [session.view, draftItems]);
  // 每次渲染新建数组会让牌库对齐白跑一次。
  const actionList = useMemo(() => actionsOf(previewItems, actions), [previewItems, actions]);
  const revealNames = useRevealNames();
  const revealStageNames = useRevealStageNames();
  const npcFullInfo = useNpcFullInfo();
  const turnOrderProjectionOnMap = useTurnOrderProjectionOnMap();
  const historyContext = useMemo(
    () => buildEventContext(session.view, roster),
    [session.view, roster],
  );

  function editDraft(action: WearDraftAction) {
    setDraftItems((previous) => {
      const base = previous ?? baseItems;
      return editWearItems(base, action) ?? previous;
    });
  }

  /** 推进：等待模拟作业终态后再更新会话与事件。 */
  function step() {
    if (pending) {
      return;
    }
    const mine =
      session.round?.nextActors.some((next) => next.actorId === session.view.viewer.actorId) ??
      false;
    const actor = session.round?.nextActors[0] ?? null;
    const present = session.view.stage.actors.find((entry) => entry.actorId === actor?.actorId);
    const rosterActor = roster
      .flatMap((stage) => stage.actors)
      .find((entry) => entry.id === actor?.actorId);
    const otherLabel =
      actor === null
        ? "下一位"
        : present !== undefined
          ? labeledActorName(present)
          : rosterActor !== undefined
            ? displayActorName(rosterActor.name, rosterActor.signatureSeq)
            : actor.actorName;
    setPending(true);
    setJobNote(mine ? "正在提交你的回合…" : `正在执行 ${otherLabel} 的回合…`);
    void (async () => {
      try {
        await waitMockJob();
        setJobNote("正在整理舞台…");
        await waitMockJob();
        if (mine) {
          const draft = draftStore.draft;
          const plannedMoveNow = plannedMoveOf(draft);
          const plannedPickupNow = plannedPickupOf(draft);
          const announced = plannedAnnounceOf(draft);
          const emanated = plannedEmanateOf(draft);
          const dialogues = plannedDialoguesOf(draft);
          const wearChangedNow =
            draftItems !== null && wearChanged(session.view.viewer.items, draftItems);
          let nextData = session;
          if (wearChangedNow && draftItems !== null) {
            nextData = commitWear(nextData, draftItems, appearances);
          }
          if (plannedPickupNow !== null) {
            nextData = pickupItem(nextData, plannedPickupNow);
          }
          const events: MockEventInput[] = [];
          const viewerLabel = selfLabelOf(session.view);
          for (const dialogue of dialogues) {
            const message = dialogue.message.trim();
            if (message.length === 0) {
              continue;
            }
            const target = session.view.stage.actors.find(
              (entry) => entry.signatureSeq === dialogue.targetSignatureSeq,
            );
            const targetName =
              target === undefined
                ? "未命名者"
                : displayActorName(target.name, target.signatureSeq);
            events.push({
              kind: dialogue.kind,
              content:
                dialogue.kind === "whisper"
                  ? `${viewerLabel}对${targetName}耳语：${message}`
                  : `${viewerLabel}对${targetName}说：「${message}」`,
              sourceActorId: session.view.viewer.actorId,
              targetActorId: target?.actorId ?? null,
            });
          }
          const announceMessage = announced?.message.trim() ?? "";
          if (announceMessage.length > 0) {
            events.push({
              kind: "announce",
              content: `${viewerLabel}公开说：${announceMessage}`,
              sourceActorId: session.view.viewer.actorId,
            });
          }
          const emanateMessage = emanated?.message.trim() ?? "";
          if (emanateMessage.length > 0) {
            events.push({
              kind: "emanate",
              content: `${viewerLabel}发出：${emanateMessage}`,
              sourceActorId: session.view.viewer.actorId,
            });
          }
          const hasAction =
            wearChangedNow ||
            plannedPickupNow !== null ||
            plannedMoveNow !== null ||
            dialogues.some((entry) => entry.message.trim().length > 0) ||
            announceMessage.length > 0 ||
            emanateMessage.length > 0;
          if (!hasAction) {
            events.push({
              kind: "wait",
              content: `${viewerLabel}留在原地，继续观察四周。`,
              sourceActorId: session.view.viewer.actorId,
            });
          }
          if (events.length > 0) {
            nextData = appendEvents(nextData, events);
          }
          const targetStageId =
            plannedMoveNow === null ? null : moveTargetOf(session, plannedMoveNow);
          const arrived = targetStageId !== null ? moveTo(targetStageId) : null;
          if (arrived !== null) {
            setSession(arrived);
            setEventBaseline(arrived.view.messageCursor);
          } else {
            setSession(advanceTurn(nextData));
          }
          setDraftItems(null);
          draftStore.reset();
        } else {
          const events = actor === null ? [] : (turnEvents[actor.actorId] ?? []);
          const nextData = appendEvents(session, events, {
            sourceActorId: actor?.actorId ?? null,
          });
          setSession(advanceTurn(nextData));
        }
      } finally {
        setPending(false);
        setJobNote(null);
      }
    })();
  }

  function saveSnapshot() {
    if (saving) {
      return;
    }
    setSaving(true);
    setSaved(false);
    void (async () => {
      try {
        await waitMockJob();
        const entry: GameSnapshotSummary = {
          snapshotId: `mock-${String(snapshots.length + 1).padStart(2, "0")}`,
          createdAt: "2026-04-12T10:00:00.000Z",
        };
        setSnapshots((previous) => [entry, ...previous]);
        setSaved(true);
      } finally {
        setSaving(false);
      }
    })();
  }

  return (
    <>
      <StagePage
        view={previewView}
        round={session.round}
        actions={actionList}
        play={{ pending, onStep: step }}
        events={{ messages: session.history, baseline: eventBaseline, mode: "viewer" }}
        eventsSuspended={pending}
        equipment={{
          pending: false,
          changed: wearIsChanged,
          error: null,
          // mock 不跑授权，门禁照旧开着。
          allowed: { equip: true, unequip: true },
          // mock 没有会失败的服务端：提示永远不出现。
          onDismissError: () => undefined,
          onEquip: (itemSeq) => editDraft({ kind: "equip", itemSeq }),
          onUnequip: (itemSeq) => editDraft({ kind: "unequip", itemSeq }),
        }}
        draft={draftStore.draft}
        planMove={draftStore.planMove}
        planPickup={draftStore.planPickup}
        planAnnounce={draftStore.planAnnounce}
        planEmanate={draftStore.planEmanate}
        dialogues={{
          plan: draftStore.planDialogue,
          unplan: draftStore.unplanDialogue,
          retarget: draftStore.retargetDialogues,
          unplanAt: draftStore.unplanDialoguesAt,
        }}
        addIdentity={(targetSignatureSeq, name) =>
          setSession((previous) => recognize(previous, targetSignatureSeq, name))
        }
        roster={roster}
        revealNames={revealNames}
        revealStageNames={revealStageNames}
        npcFullInfo={npcFullInfo}
        showTurnOrderProjectionOnMap={turnOrderProjectionOnMap}
        discardDraft={() => {
          draftStore.reset();
          setDraftItems(null);
        }}
        renderActions={({ onClose }) => (
          <ActionsDialog actions={actionList} loading={false} error={null} onClose={onClose} />
        )}
        renderHistory={({ onClose }) => (
          <HistoryDrawer
            onClose={onClose}
            context={historyContext}
            revealNames={revealNames}
            revealStageNames={revealStageNames}
            history={{
              items: session.history,
              total: session.history.length,
              hasMore: false,
              loadMore: () => undefined,
              loading: false,
              loadingMore: false,
            }}
          />
        )}
        renderSaves={({ onClose }) => (
          <SaveDialog
            gameName={session.view.game.name}
            snapshots={snapshots}
            loading={false}
            listError={null}
            saving={saving}
            saveError={null}
            saved={saved}
            onSave={saveSnapshot}
            onClose={onClose}
          />
        )}
      />
      {pending ? <TurnRunningDialog progress={jobNote ?? "处理中"} /> : null}
    </>
  );
}

/**
 * 走一趟之后跳到哪一屏：`剧本 → 从哪个状态 → 走到哪个舞台 → 哪一屏`。
 *
 * mock 只有「一屏 × 状态」，没有真正的世界，所以这一步是手写的一条边：只写
 * fixture 里真的连着的两屏，缺了就是「走不过去」，按一下什么都换不了。
 */
const MOCK_MOVES: Record<string, Record<string, Record<string, string>>> = {
  "dark-fantasy:broken-bridge-inn": {
    // 炉厅这一屏我还没动手，所以只有从这里出发的两趟走得通。
    active: { st2: "kitchen", st3: "yard" },
    ready: { st2: "kitchen", st3: "yard" },
    kitchen: { st1: "active" },
    yard: { st1: "active" },
  },
  "dark-fantasy:bell-monastery": {
    // 棺材里只有一条路：爬回墓园。
    coffin: { "st-graveyard": "graveyard" },
  },
  "dark-fantasy:crow-grave": {
    watchtower: { "st-graveyard": "graveyard" },
    cellar: { "st-graveyard": "graveyard" },
  },
};

/** 一局在 mock 里的整页：按「剧本 × 状态」取 fixture。 */
export function MockGame({ pack, state }: { pack: string; state: string }) {
  const view = gameVariants[pack]?.[state];
  if (view === undefined) {
    throw new Error(`mock 里没有 ${pack} 的 ${state}`);
  }
  const history = gameHistories[pack]?.[state] ?? [];
  const actions = gameActions[pack]?.[state] ?? [];
  const resolveMove: MockMoveResolver = (stageId) => {
    const next = MOCK_MOVES[pack]?.[state]?.[stageId];
    const nextView = next === undefined ? undefined : gameVariants[pack]?.[next];
    if (next === undefined || nextView === undefined) {
      return null;
    }
    return {
      view: nextView,
      round: gameRounds[pack]?.[next] ?? null,
      history: gameHistories[pack]?.[next] ?? [],
    };
  };

  return (
    <MockStage
      data={{ view, round: gameRounds[pack]?.[state] ?? null, history }}
      roster={stageRosterOf(pack, state)}
      moveTo={resolveMove}
      turnEvents={gameTurnEvents[pack]?.[state] ?? {}}
      actions={{ armed: actions, bare: bareActions[pack]?.[state] }}
      appearances={{
        dressed: gameDressedAppearances[pack] ?? view.viewer.appearance,
        bare: gameBareAppearances[pack] ?? view.viewer.appearance,
      }}
    />
  );
}

/** 目录里的局内页：一个剧本一屏，状态取自那个剧本的 fixture。 */
export const innMock = defineMockPage<InnState>({
  key: "game-inn",
  title: "局内 · 断桥客栈",
  page: "game",
  script: "dark-fantasy:broken-bridge-inn",
  note: "旅人是生客：另外两个人还是未命名者",
  states: innFixtures,
  notes: {
    active: "开局：两个人在炉厅，两个出口都开着",
    ready: "轮到旅人：先部署再推进，看主角与 NPC 两段事件弹窗",
    packed: "随身道具塞满：用来看手牌滚动，记录是空的",
    changed: "换装之后：羊毛斗篷上身，旧斗篷退回随身道具",
    named: "记过称呼：卡面换成旅人自己的叫法",
    sameName: "两个人都被叫成同一个称呼：标题仍写称呼，标记 unnamed",
    kitchen: "进了灶房：只有自己跟过来，画布上只剩一张卡",
    lanes: "三个舞台同时推进：键上列着三个人",
    yard: "走进后院：雨把这一身淋透，外观跟着换一段",
  },
  render: (state) => <MockGame pack="dark-fantasy:broken-bridge-inn" state={state} />,
});

export const bellMock = defineMockPage<BellMonasteryState>({
  key: "game-bell",
  title: "局内 · 枯钟修道院",
  page: "game",
  script: "dark-fantasy:bell-monastery",
  note: "墓园里那三个人都是未命名者：无名者谁也不认识",
  states: bellMonasteryFixtures,
  notes: {
    coffin: "开局：他还在棺材里，只有一条往上爬的路",
    graveyard: "爬到墓园：三个人都不认识，都是未命名者",
  },
  render: (state) => <MockGame pack="dark-fantasy:bell-monastery" state={state} />,
});

export const crowMock = defineMockPage<CrowGraveState>({
  key: "game-crow",
  title: "局内 · 鸦葬岗",
  page: "game",
  script: "dark-fantasy:crow-grave",
  note: "薇拉开局隐匿，所以卡面上只有两个人",
  states: crowGraveFixtures,
  notes: {
    graveyard: "开局：两条边都封着",
    watchtower: "塔门开后：塔上看得到河谷栈道，但塌了过不去",
    cellar: "收束：局已关，停在封尸窖的尽头",
  },
  render: (state) => <MockGame pack="dark-fantasy:crow-grave" state={state} />,
});
