import { useState } from "react";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import ActionsDialog from "../../pages/game/ActionsDialog";
import HistoryDrawer from "../../pages/game/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import { defineMockPage } from "../defineMockPage";
import { gameActions } from "../fixtures/actions";
import { gameHistories, gameOrders, gameVariants } from "../fixtures/game";

/** 顺位口径照服务端：计数最少者，同值取名次靠前。 */
function nextOf(entries: ActionOrder["entries"]): ActionOrder["nextActor"] {
  const alive = entries.filter((entry) => entry.alive);
  if (alive.length === 0) {
    return null;
  }
  const least = Math.min(...alive.map((entry) => entry.turnsTaken));
  const at = alive.find((entry) => entry.turnsTaken === least);
  return at === undefined
    ? null
    : {
        position: at.position,
        actorId: at.actorId,
        actorName: at.actorName,
        control: at.control,
      };
}

/** 给某个人记一个回合；名次与快照不动，只有计数前进。 */
function advance(order: ActionOrder, actorId: string): ActionOrder {
  const entries = order.entries.map((entry) =>
    entry.actorId === actorId ? { ...entry, turnsTaken: entry.turnsTaken + 1 } : entry,
  );
  return { ...order, entries, nextActor: nextOf(entries) };
}

/**
 * 局内页的 mock 版：数据全由 fixture 给，播放键在本地照同一套口径推。
 *
 * 它不连服务端，所以「一回合」在这里只是计数 +1：画面能演的是**顺位怎么走、
 * ▶ 停在哪**——那正是这一版要对照的东西。真实回合的后果由真数据给出。
 */
function MockStage({
  view,
  order,
  history,
  actions,
}: {
  view: GameView;
  order: ActionOrder | null;
  history: GameMessage[];
  actions: ViewerAction[];
}) {
  const [current, setCurrent] = useState(order);

  // 一按一个回合，谁都不例外：轮到玩家那一下就是空过。
  const step = () => {
    setCurrent((previous) => {
      const next = previous?.nextActor ?? null;
      return previous === null || next === null ? previous : advance(previous, next.actorId);
    });
  };

  return (
    <StagePage
      view={view}
      order={current}
      play={{ pending: false, onStep: step }}
      renderActions={({ onClose }) => (
        <ActionsDialog actions={actions} loading={false} error={null} onClose={onClose} />
      )}
      renderHistory={({ onClose }) => (
        <HistoryDrawer
          onClose={onClose}
          history={{
            items: history,
            total: history.length,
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
        view={view}
        order={gameOrders[pack]?.[state] ?? null}
        history={history}
        actions={actions}
      />
    );
  },
});
