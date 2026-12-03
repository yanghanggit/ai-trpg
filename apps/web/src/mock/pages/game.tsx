import { useState } from "react";
import ActionsDialog from "../../pages/game/ActionsDialog";
import HistoryDrawer from "../../pages/game/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import { defineMockPage } from "../defineMockPage";
import { bareActions, gameActions } from "../fixtures/actions";
import {
  gameBareAppearances,
  gameDressedAppearances,
  gameHistories,
  gameOrders,
  gameVariants,
} from "../fixtures/game";
import {
  commitWear,
  type MockActionLists,
  type MockAppearances,
  type MockGameData,
  mockActions,
  passTurn,
  previewWear,
} from "./mockGame";

/**
 * 局内页的 mock 版：数据全由 fixture 给，换装与播放都只换一份快照。
 *
 * 它不连服务端，但流程照服务器走——试穿读一份预览，提交换一份新数据（`./mockGame`）。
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
      play={{ pending: false, onStep: () => setSession(passTurn) }}
      wear={{
        pending: false,
        error: null,
        onPreview: async (slots) => previewWear(session, actions, slots),
        onApply: (slots) => setSession((previous) => commitWear(previous, slots, appearances)),
      }}
      renderActions={({ onClose, actions: previewed }) => (
        <ActionsDialog
          actions={previewed ?? mockActions(session, actions)}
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

export const gameMock = defineMockPage<string, string>({
  key: "game",
  title: "局内",
  packs: gameVariants,
  render: ({ pack, state }) => {
    const view = gameVariants[pack]?.[state];
    const history = gameHistories[pack]?.[state] ?? [];
    const actions = gameActions[pack]?.[state] ?? [];
    // 目录与深链接都已经校验过这一对，取不到只可能是有人手改了 URL。
    if (view === undefined) {
      throw new Error(`mock 里没有 ${pack} 的 ${state}`);
    }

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
  },
});
