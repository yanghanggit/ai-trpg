import { useEffect, useState } from "react";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import Dialog from "../../pages/game/Dialog";
import HistoryDrawer from "../../pages/game/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import { defineMockPage } from "../defineMockPage";
import { gameHistories, gameOrders, gameVariants } from "../fixtures/game";

/** 一步之间留一点时间，让「谁动了」看得见；正式端也是按回合逐个推。 */
const STEP_MS = 700;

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
}: {
  view: GameView;
  order: ActionOrder | null;
  history: GameMessage[];
}) {
  const [current, setCurrent] = useState(order);
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!playing || current === null) {
      return;
    }
    const next = current.nextActor;
    if (next === null) {
      setPlaying(false);
      return;
    }
    // 轮到玩家：停手等人，不替他记空回合——正式端的停止条件同一条。
    if (next.control === "player") {
      setPlaying(false);
      setNote(`轮到 ${next.actorName}`);
      return;
    }
    const timer = setTimeout(() => {
      setCurrent((previous) => (previous === null ? previous : advance(previous, next.actorId)));
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, current]);

  const toggle = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    const next = current?.nextActor ?? null;
    setNote(next?.control === "player" ? `轮到 ${next.actorName}` : null);
    setPlaying(next !== null && next.control !== "player");
  };

  return (
    <StagePage
      view={view}
      order={current}
      play={{ state: playing ? "playing" : "idle", onToggle: toggle }}
      notice={note === null ? undefined : <p className="muted">{note}</p>}
      renderTurn={({ onClose }) => (
        <Dialog title="动作" onClose={onClose}>
          <p className="muted">正式端在这里提交一个动作：入队之后，结果由作业终态给出。</p>
          <button type="button" className="button" onClick={onClose}>
            提交这一回合
          </button>
        </Dialog>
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
    // 目录与深链接都已经校验过这一对，取不到只可能是有人手改了 URL。
    if (view === undefined) {
      throw new Error(`mock 里没有 ${pack} 的 ${state}`);
    }

    return <MockStage view={view} order={gameOrders[pack]?.[state] ?? null} history={history} />;
  },
});
