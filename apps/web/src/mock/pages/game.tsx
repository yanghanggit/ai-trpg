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

type Item = GameView["viewer"]["items"][number];

/**
 * 本地换装：把一件穿上，同槽原有的那件退回背包。
 *
 * 口径照服务端的 `equipSlot`：穿上不离开背包，只是多了「穿在哪」这个读数，
 * 被顶下来的那件少掉它。真实换装还会推动外观，这里不演那一步。
 */
function equip(previous: Item[], name: string): Item[] {
  const item = previous.find((entry) => entry.name === name);
  const slot = item?.wearableSlot;
  if (item === undefined || slot === undefined) {
    return previous;
  }
  return previous.map((entry) => {
    if (entry.name === name) {
      return { ...entry, wornSlot: slot };
    }
    // 同槽的其它那件被替换下来。
    const { wornSlot: _dropped, ...rest } = entry;
    return entry.wornSlot?.key === slot.key ? rest : entry;
  });
}

/** 本地卸下：这个槽空出来，道具留在背包里。 */
function unequip(previous: Item[], name: string): Item[] {
  return previous.map((entry) => {
    if (entry.name !== name) {
      return entry;
    }
    const { wornSlot: _dropped, ...rest } = entry;
    return rest;
  });
}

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
  // 换装在本地翻：这一版要演的是「按钮、状态行、本人面板跟着变」，不是作业。
  const [items, setItems] = useState(view.viewer.items);

  // 一按一个回合，谁都不例外：轮到玩家那一下就是空过。
  const step = () => {
    setCurrent((previous) => {
      const next = previous?.nextActor ?? null;
      return previous === null || next === null ? previous : advance(previous, next.actorId);
    });
  };

  return (
    <StagePage
      view={{ ...view, viewer: { ...view.viewer, items } }}
      order={current}
      play={{ pending: false, onStep: step }}
      wear={{
        pending: false,
        error: null,
        onEquip: (item) => setItems((previous) => equip(previous, item.name)),
        onUnequip: (item) => setItems((previous) => unequip(previous, item.name)),
      }}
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
