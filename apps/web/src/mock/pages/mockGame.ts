import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";

/**
 * mock 的「服务器」：一份数据快照 + 几个纯函数。
 *
 * 形状照接口来——`equipItem` / `unequipItem` / `passTurn` 各换一份新快照
 * （一次提交就是一个回合）。不发请求；页面代码与正式端同一份。
 */

type Item = GameView["viewer"]["items"][number];

type ViewerFinals = GameView["viewer"]["finals"];

/** 一局的全部数据：投影、顺位、事件流，换装与播放都只换这一份。 */
export type MockGameData = {
  view: GameView;
  order: ActionOrder | null;
  history: GameMessage[];
};

/** 一个剧本的两份可用动作清单：武器槽有没有东西，决定借不借得出挥击。 */
export type MockActionLists = {
  armed: ViewerAction[];
  bare?: ViewerAction[];
};

/** 提交换装后外观换成哪一段：两段都由 fixture 写好。 */
export type MockAppearances = { dressed: string; bare: string };

/** 一件道具的穿戴标记：槽位听它的 `wearableSlot`，展示名照抄。 */
function wornMark(item: Item): Item {
  const slot = item.wearableSlot?.key;
  return slot === undefined
    ? item
    : { ...item, wornSlot: { key: slot, label: item.wearableSlot?.label ?? slot } };
}

/** 把某个槽让给这件：同槽原有的那件摘掉穿戴标记（它仍留在背包里）。 */
function wearInSlot(items: readonly Item[], item: Item): Item[] {
  const slot = item.wearableSlot?.key;
  return items.map((entry) => {
    if (entry.name === item.name) {
      return wornMark(entry);
    }
    return slot !== undefined && entry.wornSlot?.key === slot
      ? (({ wornSlot: _dropped, ...rest }) => rest)(entry)
      : entry;
  });
}

function withoutWorn(items: readonly Item[], itemName: string): Item[] {
  return items.map((entry) =>
    entry.name === itemName ? (({ wornSlot: _dropped, ...rest }) => rest)(entry) : entry,
  );
}

/** mock 没有引擎：把在穿的伤害 / 格挡加到力量上。正式端由服务端算，客户端只渲染。 */
function finalsOf(items: readonly Item[], stats: GameView["viewer"]["stats"]): ViewerFinals {
  const worn = items.filter((item) => item.wornSlot !== undefined);
  const readOf = (label: string) =>
    worn.reduce(
      (total, item) =>
        total +
        item.reads
          .filter((read) => read.label === label)
          .reduce((sum, read) => sum + read.value, 0),
      0,
    );
  const strength = stats.find((stat) => stat.key === "strength")?.value ?? 0;
  return [
    { key: "damage", label: "伤害", value: strength + readOf("伤害") },
    { key: "block", label: "格挡", value: readOf("格挡") },
  ];
}

/** 可用动作按「武器槽上有没有东西」在两份清单之间切；不重算来源。 */
export function actionsOf(items: readonly Item[], actions: MockActionLists): ViewerAction[] {
  const armed = items.some((item) => item.wornSlot?.key === "weapon");
  return !armed && actions.bare !== undefined ? actions.bare : actions.armed;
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
    : { position: at.position, actorId: at.actorId, actorName: at.actorName, control: at.control };
}

function advance(order: ActionOrder, actorId: string): ActionOrder {
  const entries = order.entries.map((entry) =>
    entry.actorId === actorId ? { ...entry, turnsTaken: entry.turnsTaken + 1 } : entry,
  );
  return { ...order, entries, nextActor: nextOf(entries) };
}

/** 播放键：把「轮到的那位」记一个回合。 */
export function passTurn(data: MockGameData): MockGameData {
  const next = data.order?.nextActor ?? null;
  if (data.order === null || next === null) {
    return data;
  }
  return { ...data, order: advance(data.order, next.actorId) };
}

/**
 * 一次换装：换一份新快照——槽位、外观、事件流与顺位一次对齐，玩家自己记一个回合。
 *
 * 与正式端同一个写法：一次提交一条世界事实，序号接着走。
 */
function applyWear(
  data: MockGameData,
  items: readonly Item[],
  kind: "equip" | "unequip",
  appearance: string,
  content: string,
): MockGameData {
  const { viewer, stage } = data.view;
  const sequence = (data.history.at(-1)?.sequence ?? 0) + 1;
  const added: GameMessage = {
    id: `local-${sequence}`,
    sequence,
    kind,
    stageId: stage.id,
    sourceActorId: viewer.actorId,
    targetActorId: null,
    visibility: "stage",
    content,
    createdAt: new Date().toISOString(),
  };

  return {
    order: data.order === null ? null : advance(data.order, viewer.actorId),
    history: [...data.history, added],
    view: {
      ...data.view,
      // 事件流往前走一条，未读数就跟着长一条。
      messageCursor: data.view.messageCursor + 1,
      viewer: { ...viewer, items: [...items], finals: finalsOf(items, viewer.stats), appearance },
      stage: {
        ...stage,
        actors: stage.actors.map((actor) => (actor.self ? { ...actor, appearance } : actor)),
      },
    },
  };
}

/** 换上一件：同槽那件被换下（仍留在背包），外观换成穿过的那一段。 */
export function equipItem(
  data: MockGameData,
  itemName: string,
  appearances: MockAppearances,
): MockGameData {
  const { viewer } = data.view;
  const item = viewer.items.find((entry) => entry.name === itemName);
  const slot = item?.wearableSlot;
  if (item === undefined || slot === undefined) {
    return data;
  }
  const replaced = viewer.items.find((entry) => entry.wornSlot?.key === slot.key);
  const clause =
    replaced === undefined || replaced.name === item.name
      ? `穿上了${item.name}（${slot.label}）`
      : `穿上了${item.name}（${slot.label}），换下了${replaced.name}`;
  return applyWear(
    data,
    wearInSlot(viewer.items, item),
    "equip",
    appearances.dressed,
    `${viewer.name}${clause}。`,
  );
}

/** 脱下一件：它留在背包里，只是不再计入穿戴。 */
export function unequipItem(
  data: MockGameData,
  itemName: string,
  appearances: MockAppearances,
): MockGameData {
  const { viewer } = data.view;
  const item = viewer.items.find((entry) => entry.name === itemName);
  if (item?.wornSlot === undefined) {
    return data;
  }
  return applyWear(
    data,
    withoutWorn(viewer.items, itemName),
    "unequip",
    appearances.bare,
    `${viewer.name}卸下了${item.name}（${item.wornSlot.label}）。`,
  );
}

/** 页面读的那份动作清单：按当前快照的穿戴切。 */
export function mockActions(data: MockGameData, actions: MockActionLists): ViewerAction[] {
  return actionsOf(data.view.viewer.items, actions);
}
