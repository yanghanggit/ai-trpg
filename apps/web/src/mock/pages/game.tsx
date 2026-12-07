import { useState } from "react";
import ActionsDialog from "../../pages/game/ActionsDialog";
import HistoryDrawer from "../../pages/game/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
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
  mockActions,
  recognize,
  unequipItem,
} from "./mockGame";

/** 局内页的 mock 版：数据由 fixture 给，换装与播放都只换一份快照（`./mockGame`）。 */
function MockStage({
  data,
  actions,
  appearances,
}: {
  data: MockGameData;
  actions: MockActionLists;
  appearances: MockAppearances;
}) {
  const [session, setSession] = useState(data);
  /** 这一回合攒下的称呼：与正式端一样，等「推动」那一下才跟着回合走出去。 */
  const [planned, setPlanned] = useState<{ target: string; name: string }[]>([]);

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
          setSession((previous) =>
            advanceTurn(
              mine
                ? planned.reduce((acc, entry) => recognize(acc, entry.target, entry.name), previous)
                : previous,
              appearances,
            ),
          );
          if (mine) {
            setPlanned([]);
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

/** 一局在 mock 里的整页：按「剧本 × 状态」取 fixture。 */
export function MockGame({ pack, state }: { pack: string; state: string }) {
  const view = gameVariants[pack]?.[state];
  if (view === undefined) {
    throw new Error(`mock 里没有 ${pack} 的 ${state}`);
  }
  const history = gameHistories[pack]?.[state] ?? [];
  const actions = gameActions[pack]?.[state] ?? [];

  return (
    <MockStage
      data={{ view, order: gameOrders[pack]?.[state] ?? null, history }}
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
