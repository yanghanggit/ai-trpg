import { useState } from "react";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { EquipmentPreview, EquipmentSlots } from "../../features/games/useEquipmentPreview";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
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

type Item = GameView["viewer"]["items"][number];

type SlotKey = NonNullable<Item["wornSlot"]>["key"];

/** 槽位索引：把投影里「穿着」读成槽 → 名字，与 StagePage 同一口径。 */
function slotsOf(items: readonly Item[]): EquipmentSlots {
  const slots: EquipmentSlots = {};
  for (const item of items) {
    const slot = item.wornSlot?.key;
    if (slot !== undefined) {
      slots[slot] = item.name;
    }
  }
  return slots;
}

/**
 * 本地预览：照服务端的口径把整份布局翻成穿戴读数。
 *
 * 穿上不离开背包，只是多了「穿在哪」这个读数；被顶下来的那件少掉它。
 * mock 没有引擎的派生值，所以读数（伤害 / 格挡 / 属性）原样照抄——这一版演的是
 * 「穿着翻没翻、按钮与记录跟不跟」，不是数值。
 */
function previewOf(items: readonly Item[], slots: EquipmentSlots): Item[] {
  return items.map((entry) => {
    const slot = (Object.keys(slots) as SlotKey[]).find((key) => slots[key] === entry.name);
    if (slot === undefined) {
      const { wornSlot: _dropped, ...rest } = entry;
      return rest;
    }
    return { ...entry, wornSlot: { key: slot, label: entry.wearableSlot?.label ?? slot } };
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

/** 播放键：把「轮到的那位」记一个回合，顺位交给下一个计数最少的人。 */
function passToNext(previous: ActionOrder | null): ActionOrder | null {
  const next = previous?.nextActor ?? null;
  return previous === null || next === null ? null : advance(previous, next.actorId);
}

/**
 * 提交一次玩家动作：记的是**自己**这一个回合，不管顺位此刻停在谁身上。
 *
 * 换装也走这条路——它会推动外观重算，旁人看得见，所以服务端同样 +1。
 * 计数变了不一定换人：顺位只认「谁最少」，自己本来就不是最少的时候，它停在原地。
 */
function takeOwnTurn(previous: ActionOrder | null, actorId: string): ActionOrder | null {
  return previous === null ? null : advance(previous, actorId);
}

/**
 * 局内页的 mock 版：数据全由 fixture 给，播放键在本地照同一套口径推。
 *
 * 它不连服务端，所以「一回合」在这里只是计数 +1：画面能演的是**顺位怎么走、
 * 顺位停在哪**——那正是这一版要对照的东西。真实回合的后果由真数据给出。
 */
function MockStage({
  view,
  order,
  history,
  actions,
  actionsBare,
  dressed,
  bare,
}: {
  view: GameView;
  order: ActionOrder | null;
  history: GameMessage[];
  actions: ViewerAction[];
  /** 空手时的那一份；手上本来就没武器的剧本不给这个字段。 */
  actionsBare?: ViewerAction[];
  /** 穿上包里那件能穿的东西之后，人看起来是什么样。 */
  dressed: string;
  /** 把身上那件收起来之后，人看起来是什么样。 */
  bare: string;
}) {
  const [current, setCurrent] = useState(order);
  // 记录也跟着换装长两行：穿脱一条、外观一条（正式端就是这么写的）。
  const [entries, setEntries] = useState(history);
  // 未读数是「事件流走到第几条」减「读到第几条」，所以本地也得跟着往前走。
  const [cursor, setCursor] = useState(view.messageCursor);
  // 换装会推动外观重算，旁人看得见；mock 没有模型，换的是事先写好的那一段。
  const [appearance, setAppearance] = useState(view.viewer.appearance);
  // 换装在本地翻：这一版要演的是「按钮、状态行、本人面板跟着变」，不是作业。
  const [items, setItems] = useState(view.viewer.items);
  // 可用动作随穿戴变：这里只读一个事实（武器槽上有没有东西），不重算来源。
  const armedIn = (candidate: readonly Item[]) =>
    candidate.some((item) => item.wornSlot?.key === "weapon");
  const actionsFor = (candidate: readonly Item[]) =>
    !armedIn(candidate) && actionsBare !== undefined ? actionsBare : actions;
  const available = actionsFor(items);

  // 一按一个回合，谁都不例外：轮到玩家那一下就是空过。
  const step = () => setCurrent(passToNext);

  /**
   * 在记录末尾补一条：序号接着走，其余字段按「发生在本舞台、公开」补齐。
   *
   * 只补穿脱那一条。正式端换装还会写一条 `appearance`（外观重算的结果），那是模型的产物——
   * mock 没有模型，重造一段「新外观」的文案只会写出与投影不一致的假话。那条在静态的
   * 「换装之后」记录里手写了一份，演的是同一件事。
   */
  const log = (kind: string, content: string) => {
    setCursor((previous) => previous + 1);
    setEntries((previous) => {
      const sequence = (previous.at(-1)?.sequence ?? 0) + 1;
      return [
        ...previous,
        {
          id: `local-${sequence}`,
          sequence,
          kind,
          stageId: view.stage.id,
          sourceActorId: view.viewer.actorId,
          targetActorId: null,
          visibility: "stage" as const,
          content,
          createdAt: new Date().toISOString(),
        },
      ];
    });
  };

  return (
    <StagePage
      view={{
        ...view,
        messageCursor: cursor,
        viewer: { ...view.viewer, items, appearance },
        // 卡上那份外观也要跟着换：泡泡说的就是它。
        stage: {
          ...view.stage,
          actors: view.stage.actors.map((actor) => (actor.self ? { ...actor, appearance } : actor)),
        },
      }}
      order={current}
      play={{ pending: false, onStep: step }}
      wear={{
        pending: false,
        error: null,
        // 试穿只翻读数：不记回合、不改外观（正式端也只有预览，没有推理）。
        onPreview: async (slots) => {
          const next = previewOf(items, slots);
          const unchanged = view.viewer.equipmentSlots.every(
            (slot) => slotsOf(items)[slot.key] === slots[slot.key],
          );
          const preview: EquipmentPreview = {
            items: next,
            stats: view.viewer.stats,
            actions: actionsFor(next),
            unchanged,
          };
          return preview;
        },
        // 确认提交：一次算一个回合、换一次外观、记录逐件长（正式端就是这么写的）。
        onApply: (slots) => {
          const before = slotsOf(items);
          const next = previewOf(items, slots);
          const gained = (Object.keys(slots) as SlotKey[]).some(
            (key) => slots[key] !== undefined && before[key] !== slots[key],
          );
          setAppearance(gained ? dressed : bare);
          setItems(next);
          setCurrent((previous) => takeOwnTurn(previous, view.viewer.actorId));
          for (const slot of view.viewer.equipmentSlots) {
            const from = before[slot.key];
            const to = slots[slot.key];
            if (from === to) {
              continue;
            }
            if (to === undefined && from !== undefined) {
              log("unequip", `${view.viewer.name}卸下了${from}（${slot.label}）。`);
            } else if (to !== undefined) {
              log("equip", `${view.viewer.name}穿上了${to}（${slot.label}）。`);
            }
          }
        },
      }}
      renderActions={({ onClose, actions: previewed }) => (
        <ActionsDialog
          actions={previewed ?? available}
          loading={false}
          error={null}
          onClose={onClose}
        />
      )}
      renderHistory={({ onClose }) => (
        <HistoryDrawer
          onClose={onClose}
          history={{
            items: entries,
            total: entries.length,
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
        actionsBare={bareActions[pack]?.[state]}
        dressed={gameDressedAppearances[pack] ?? view.viewer.appearance}
        bare={gameBareAppearances[pack] ?? view.viewer.appearance}
      />
    );
  },
});
