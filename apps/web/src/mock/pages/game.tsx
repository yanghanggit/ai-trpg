import { useState } from "react";
import ActionsDialog from "../../pages/game/ActionsDialog";
import HistoryDrawer from "../../pages/game/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import type { PlannedMove } from "../../pages/game/stage/stageView";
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
import {
  advanceTurn,
  equipItem,
  type MockActionLists,
  type MockAppearances,
  type MockGameData,
  type MockMoveResolver,
  mockActions,
  recognize,
  unequipItem,
} from "./mockGame";

/** 局内页的 mock 版：数据由 fixture 给，换装与播放都只换一份快照（`./mockGame`）。 */
function MockStage({
  data,
  actions,
  appearances,
  moveTo,
}: {
  data: MockGameData;
  actions: MockActionLists;
  appearances: MockAppearances;
  /** 走一趟跳到哪一屏：mock 没有真正的世界，只能由页面给一条显式的边。 */
  moveTo: MockMoveResolver;
}) {
  const [session, setSession] = useState(data);
  /** 这一回合攒下的称呼：与正式端一样，等「推动」那一下才跟着回合走出去。 */
  const [planned, setPlanned] = useState<{ target: string; name: string }[]>([]);
  /** 这一回合打算推开的门：同样攒着，按「推动」才走。 */
  const [plannedMove, setPlannedMove] = useState<PlannedMove | null>(null);

  return (
    <StagePage
      view={session.view}
      order={session.order}
      play={{
        pending: false,
        onStep: () => {
          // 只有轮到我时才把计划交出去；别人动手那一步不动我的账。
          const mine =
            session.order?.nextActors.some(
              (next) => next.actorId === session.view.viewer.actorId,
            ) ?? false;
          setSession((previous) => {
            // 攒了门：换到走到的那一屏（mock 的「世界」就是 fixture 之间的一条边）。
            const arrived = mine && plannedMove !== null ? moveTo(plannedMove.stageId) : null;
            return advanceTurn(
              mine
                ? planned.reduce((acc, entry) => recognize(acc, entry.target, entry.name), previous)
                : previous,
              appearances,
              arrived,
            );
          });
          if (mine) {
            setPlanned([]);
            setPlannedMove(null);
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
      move={{ planned: plannedMove, plan: setPlannedMove }}
      recognition={{
        names: planned,
        add: (target, name) =>
          setPlanned((previous) => [
            ...previous.filter((entry) => entry.target !== target),
            { target, name },
          ]),
      }}
      renderActions={({ onClose }) => (
        <ActionsDialog
          actions={mockActions(session, actions)}
          loading={false}
          error={null}
          onClose={onClose}
        />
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
  render: (state) => <MockGame pack="dark-fantasy:broken-bridge-inn" state={state} />,
});

export const bellMock = defineMockPage<BellMonasteryState>({
  key: "game-bell",
  title: "局内 · 枯钟修道院",
  page: "game",
  script: "dark-fantasy:bell-monastery",
  note: "墓园里那三个人只有编号：无名者谁也不认识",
  states: bellMonasteryFixtures,
  render: (state) => <MockGame pack="dark-fantasy:bell-monastery" state={state} />,
});

export const crowMock = defineMockPage<CrowGraveState>({
  key: "game-crow",
  title: "局内 · 鸦葬岗",
  page: "game",
  script: "dark-fantasy:crow-grave",
  note: "薇拉开局隐匿，所以卡面上只有两个人",
  states: crowGraveFixtures,
  render: (state) => <MockGame pack="dark-fantasy:crow-grave" state={state} />,
});
