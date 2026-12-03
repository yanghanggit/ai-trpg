import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { EquipmentPreview, EquipmentSlots } from "../../features/games/useEquipmentPreview";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";

/**
 * mock 的「服务器」：一份数据快照 + 几个纯函数。
 *
 * 形状照接口来——`previewWear` 回 `EquipmentPreview`（只读），`commitWear` 与 `passTurn`
 * 各换一份新快照（一次提交就是一个回合）。不发请求；页面代码与正式端同一份。
 */

type Item = GameView["viewer"]["items"][number];

type SlotKey = NonNullable<Item["wornSlot"]>["key"];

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

/** 投影里的「穿着」→ 槽位索引。 */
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

/** 整份布局 → 带 `wornSlot` 的道具列表（穿上不离开背包）。 */
function withSlots(items: readonly Item[], slots: EquipmentSlots): Item[] {
  return items.map((entry) => {
    const slot = (Object.keys(slots) as SlotKey[]).find((key) => slots[key] === entry.name);
    if (slot === undefined) {
      const { wornSlot: _dropped, ...rest } = entry;
      return rest;
    }
    return { ...entry, wornSlot: { key: slot, label: entry.wearableSlot?.label ?? slot } };
  });
}

/** mock 没有引擎：把在穿的伤害 / 格挡加到力量上。正式端由服务端算，客户端只渲染。 */
function finalsOf(
  items: readonly Item[],
  stats: EquipmentPreview["stats"],
): EquipmentPreview["finals"] {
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

/** 试穿：与 `POST /equipment/preview` 同形，只读。 */
export function previewWear(
  data: MockGameData,
  actions: MockActionLists,
  slots: EquipmentSlots,
): EquipmentPreview {
  const current = slotsOf(data.view.viewer.items);
  const items = withSlots(data.view.viewer.items, slots);
  return {
    items,
    stats: data.view.viewer.stats,
    finals: finalsOf(items, data.view.viewer.stats),
    actions: actionsOf(items, actions),
    unchanged: data.view.viewer.equipmentSlots.every(
      (slot) => current[slot.key] === slots[slot.key],
    ),
  };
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

/** 提交换装：换一份新快照——槽位、外观、事件流与顺位一次对齐，玩家自己记一个回合。 */
export function commitWear(
  data: MockGameData,
  slots: EquipmentSlots,
  appearances: MockAppearances,
): MockGameData {
  const { viewer, stage } = data.view;
  const before = slotsOf(viewer.items);
  const items = withSlots(viewer.items, slots);
  const gained = viewer.equipmentSlots.some(
    (slot) => slots[slot.key] !== undefined && before[slot.key] !== slots[slot.key],
  );
  const appearance = gained ? appearances.dressed : appearances.bare;

  // 一次提交逐件落一行世界事实（与正式端同一个写法），序号接着走。
  const added: GameMessage[] = [];
  for (const slot of viewer.equipmentSlots) {
    const from = before[slot.key];
    const to = slots[slot.key];
    if (from === to) {
      continue;
    }
    const sequence = (data.history.at(-1)?.sequence ?? 0) + added.length + 1;
    added.push({
      id: `local-${sequence}`,
      sequence,
      kind: to === undefined ? "unequip" : "equip",
      stageId: stage.id,
      sourceActorId: viewer.actorId,
      targetActorId: null,
      visibility: "stage",
      content:
        to === undefined
          ? `${viewer.name}卸下了${from}（${slot.label}）。`
          : `${viewer.name}穿上了${to}（${slot.label}）。`,
      createdAt: new Date().toISOString(),
    });
  }

  return {
    order: data.order === null ? null : advance(data.order, viewer.actorId),
    history: [...data.history, ...added],
    view: {
      ...data.view,
      // 事件流往前走几条，未读数就跟着长几条。
      messageCursor: data.view.messageCursor + added.length,
      viewer: { ...viewer, items, finals: finalsOf(items, viewer.stats), appearance },
      stage: {
        ...stage,
        actors: stage.actors.map((actor) => (actor.self ? { ...actor, appearance } : actor)),
      },
    },
  };
}

/** 页面读的那份动作清单：按当前快照的穿戴切。 */
export function mockActions(data: MockGameData, actions: MockActionLists): ViewerAction[] {
  return actionsOf(data.view.viewer.items, actions);
}
