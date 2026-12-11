import { useMemo, useState } from "react";
import { plannedMoveOf, plannedPickupOf } from "../../features/turns/turnDraft";
import { useTurnDraft } from "../../features/turns/useTurnDraft";
import { useNpcFullInfo } from "../../features/viewer/useNpcFullInfo";
import { useOrderProjectionOnMap } from "../../features/viewer/useOrderProjectionOnMap";
import { useRevealNames } from "../../features/viewer/useRevealNames";
import HistoryDrawer from "../../pages/game/history/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import ActionsDialog from "../../pages/game/sheets/ActionsDialog";
import { defineMockPage } from "../defineMockPage";
import { bareActions, gameActions } from "../fixtures/actions";
import { type BellMonasteryState, bellMonasteryFixtures } from "../fixtures/bellMonastery";
import { type InnState, innFixtures } from "../fixtures/brokenBridgeInn";
import { type CrowGraveState, crowGraveFixtures } from "../fixtures/crowGrave";
import {
  gameBareAppearances,
  gameDressedAppearances,
  gameHistories,
  gameOrders,
  gameVariants,
} from "../fixtures/game";
import { stageRosterOf } from "../fixtures/stageRosters";
import {
  advanceTurn,
  equipItem,
  type MockActionLists,
  type MockAppearances,
  type MockGameData,
  type MockMoveResolver,
  mockActions,
  pickupItem,
  recognize,
  unequipItem,
} from "./mockGame";

/** 局内页的 mock 版：数据由 fixture 给，换装与播放都只换一份快照（`./mockGame`）。 */
function MockStage({
  data,
  actions,
  appearances,
  roster,
  moveTo,
}: {
  data: MockGameData;
  actions: MockActionLists;
  appearances: MockAppearances;
  /** 这一屏所在舞台的名单：调试开关读它写真名。 */
  roster: ReturnType<typeof stageRosterOf>;
  /** 走一趟跳到哪一屏：mock 没有真正的世界，只能由页面给一条显式的边。 */
  moveTo: MockMoveResolver;
}) {
  const [session, setSession] = useState(data);
  /** 这一回合攒下的整份草稿：与正式端同一个 hook、同一套读数。 */
  const draftStore = useTurnDraft();
  const plannedMove = plannedMoveOf(draftStore.draft);
  const plannedPickup = plannedPickupOf(draftStore.draft);
  // 每次渲染新建数组会让牌库对齐白跑一轮。
  const actionList = useMemo(() => mockActions(session, actions), [session, actions]);
  const revealNames = useRevealNames();
  const npcFullInfo = useNpcFullInfo();
  const orderProjectionOnMap = useOrderProjectionOnMap();

  return (
    <StagePage
      view={session.view}
      order={session.order}
      actions={actionList}
      play={{
        pending: false,
        onStep: () => {
          // 只有轮到我时才把计划交出去；别人动手那一步不动我的账。
          const mine =
            session.order?.nextActors.some(
              (next) => next.actorId === session.view.viewer.actorId,
            ) ?? false;
          setSession((previous) => {
            // 攒下的拾取先落账：锚点上少一件，背包里多一件。
            const picked =
              mine && plannedPickup !== null
                ? pickupItem(previous, plannedPickup.anchor, plannedPickup.item)
                : previous;
            // 攒下一趟就换到那一屏。
            const arrived = mine && plannedMove !== null ? moveTo(plannedMove.stageId) : null;
            return advanceTurn(
              mine
                ? draftStore.draft.identities.reduce(
                    (acc, entry) => recognize(acc, entry.target, entry.name),
                    picked,
                  )
                : picked,
              appearances,
              arrived,
            );
          });
          if (mine) {
            draftStore.reset();
          }
        },
      }}
      equipment={{
        pending: false,
        error: null,
        // mock 不跑授权，门禁照旧开着。
        allowed: { equip: true, unequip: true },
        // mock 没有会失败的服务端：提示永远不出现。
        onDismissError: () => undefined,
        onEquip: (itemName) => setSession((previous) => equipItem(previous, itemName)),
        onUnequip: (itemName) => setSession((previous) => unequipItem(previous, itemName)),
      }}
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
      roster={roster}
      revealNames={revealNames}
      npcFullInfo={npcFullInfo}
      showOrderProjectionOnMap={orderProjectionOnMap}
      discardDraft={draftStore.reset}
      renderActions={({ onClose }) => (
        <ActionsDialog actions={actionList} loading={false} error={null} onClose={onClose} />
      )}
      renderHistory={({ onClose }) => (
        <HistoryDrawer
          onClose={onClose}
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
    />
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
      order: gameOrders[pack]?.[next] ?? null,
      history: gameHistories[pack]?.[next] ?? [],
    };
  };

  return (
    <MockStage
      data={{ view, order: gameOrders[pack]?.[state] ?? null, history }}
      roster={stageRosterOf(pack, state)}
      moveTo={resolveMove}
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
  note: "旅人是生客：另外两个人只有编号",
  states: innFixtures,
  notes: {
    active: "开局：两个人在炉厅，两个出口都开着",
    packed: "行囊塞满：用来看手牌滚动，记录是空的",
    changed: "换装之后：羊毛斗篷上身，旧斗篷退回背包",
    named: "记过称呼：卡面换成旅人自己的叫法",
    sameName: "两个人都被叫成同一个称呼：标题退回编号",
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
  note: "墓园里那三个人只有编号：无名者谁也不认识",
  states: bellMonasteryFixtures,
  notes: {
    coffin: "开局：他还在棺材里，只有一条往上爬的路",
    graveyard: "爬到墓园：三个人都不认识，只有编号",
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
