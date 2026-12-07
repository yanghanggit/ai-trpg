import { useState } from "react";
import ActionsDialog from "../../pages/game/ActionsDialog";
import HistoryDrawer from "../../pages/game/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import { defineMockPage } from "../defineMockPage";
import { bareActions, gameActions } from "../fixtures/actions";
import { type InnState, innFixtures } from "../fixtures/brokenBridgeInn";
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
  unequipItem,
} from "./mockGame";

/**
 * 局内页的 mock 版：数据全由 fixture 给，换装与播放都只换一份快照。
 *
 * 它不连服务端，但流程照服务器走——穿上 / 脱下各换一份新数据（`./mockGame`），各算一个回合。
 * 组件只吃「哪一局 × 哪一态」，所以加一个剧本不必改它，只是在文件末尾再登记一屏。
 */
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

  return (
    <StagePage
      view={session.view}
      order={session.order}
      play={{
        pending: false,
        onStep: () => setSession((previous) => advanceTurn(previous, appearances)),
      }}
      equipment={{
        pending: false,
        error: null,
        // 快照里的角色都会换装；mock 不跑授权，门禁照旧开着。
        allowed: { equip: true, unequip: true },
        // mock 没有会失败的服务端：提示永远不出现，收掉也不需要做什么。
        onDismissError: () => undefined,
        onEquip: (itemName) => setSession((previous) => equipItem(previous, itemName)),
        onUnequip: (itemName) => setSession((previous) => unequipItem(previous, itemName)),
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
 * 一局在 mock 里的整页：按「剧本 × 状态」取 fixture，再交给上面那份组件。
 *
 * 状态名与剧本名已经由目录校验过，取不到只可能是有人手改了 URL。
 */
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

/**
 * 目录里的局内页：一个剧本一屏，深链接各自独立。
 *
 * 首轮只演断桥客栈——它的状态就是 `brokenBridgeInn.ts` 的几种样子：开局、行囊塞满、
 * 换装之后，以及走去灶房与后院。另外两个剧本照这个形状各补一屏，数据已经在
 * `fixtures/game.ts` 里。
 */
export const innMock = defineMockPage<InnState>({
  key: "game-inn",
  title: "局内 · 断桥客栈",
  page: "game",
  script: "dark-fantasy:broken-bridge-inn",
  states: innFixtures,
  render: (state) => <MockGame pack="dark-fantasy:broken-bridge-inn" state={state} />,
});
