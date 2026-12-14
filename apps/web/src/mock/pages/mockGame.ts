import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";

/**
 * mock 的「服务器」：一份数据快照 + 几个纯函数。
 *
 * 形状照接口来——`editWearItems` / `commitWear` / `recognize` / `advanceTurn` 各换一份新快照。
 * 不发请求；页面代码与正式端同一份。
 */

type Item = GameView["viewer"]["items"][number];

type StageActor = GameView["stage"]["actors"][number];

type ViewerName = GameView["names"][number];

type ViewerFinals = GameView["viewer"]["finals"];

/** 走一趟之后的落点：mock 只有「一屏 × 状态」，所以这一步要由页面显式给出。 */
export type MockMoveResolver = (stageId: string) => MockGameData | null;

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
export function finalsOf(items: readonly Item[], stats: GameView["viewer"]["stats"]): ViewerFinals {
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

/** 顺位口径照服务端：名单 = 每条车道第一个还没走过账的槽位；mock 只有一条线。 */
function nextOf(order: ActionOrder): ActionOrder["nextActors"] {
  const at = order.slots.find((slot) => !slot.acted);
  return at === undefined
    ? []
    : [
        {
          actorId: at.actorId,
          actorName: at.actorName,
          control: at.control,
          alive: at.alive,
          laneId: at.laneId,
        },
      ];
}

/**
 * 把一个人的那一格勾掉，再折一次读数。
 *
 * 每个槽位都走过 = 这一遍走完，world 也收过了。真实客户端接下来会删掉这一条、开下一条；
 * mock 没有服务端，就地重开一遍（场景是连续演下去的，不是演到收工就停）。
 */
function advance(order: ActionOrder, actorId: string): ActionOrder {
  const marked = order.slots.map((slot) =>
    slot.actorId === actorId ? { ...slot, acted: true, empty: false } : slot,
  );
  const rolled =
    marked.length > 0 && marked.every((slot) => slot.acted)
      ? {
          ...order,
          slots: marked.map((slot) => ({ ...slot, acted: false, empty: false })),
          clock: order.clock + 1,
        }
      : { ...order, slots: marked };
  return {
    ...rolled,
    nextActors: nextOf(rolled),
    worldPending: false,
  };
}

/**
 * mock 自己造的事实：没有服务端，这一回合的刻就是手上那条顺位的刻。
 *
 * 事件流往前走几条，未读数就跟着长几条。
 */
function localMessages(
  data: MockGameData,
  events: readonly { kind: string; content: string }[],
): GameMessage[] {
  const first = (data.history.at(-1)?.sequence ?? 0) + 1;
  return events.map((event, index) => ({
    id: `local-${first + index}`,
    sequence: first + index,
    clock: data.order?.clock ?? 0,
    kind: event.kind,
    stageId: data.view.stage.id,
    sourceActorId: data.view.viewer.actorId,
    targetActorId: null,
    payload: {},
    content: event.content,
    createdAt: new Date().toISOString(),
  }));
}

/** 换装在世界里留下的那一条事实。 */
type WearEvent = { kind: "equip" | "unequip"; content: string };

/** 草稿上的一条换装命令；只改候选道具表。 */
export type WearDraftAction = { kind: "equip" | "unequip"; itemName: string };

/** 改不动时事件为空。 */
export function editWearItems(
  items: readonly Item[],
  action: WearDraftAction,
  actorName: string,
): { items: Item[]; event: WearEvent | null } {
  const item = items.find((entry) => entry.name === action.itemName);
  if (action.kind === "equip") {
    const slot = item?.wearableSlot;
    if (item === undefined || slot === undefined || item.wornSlot?.key === slot.key) {
      return { items: [...items], event: null };
    }
    const replaced = items.find((entry) => entry.wornSlot?.key === slot.key);
    const clause =
      replaced === undefined
        ? `穿上了${item.name}（${slot.label}）`
        : `穿上了${item.name}（${slot.label}），换下了${replaced.name}`;
    return {
      items: wearInSlot(items, item),
      event: { kind: "equip", content: `${actorName}${clause}。` },
    };
  }
  if (item?.wornSlot === undefined) {
    return { items: [...items], event: null };
  }
  return {
    items: withoutWorn(items, action.itemName),
    event: {
      kind: "unequip",
      content: `${actorName}卸下了${item.name}（${item.wornSlot.label}）。`,
    },
  };
}

/** 按每个槽上是谁比较净变化。 */
export function wearChanged(baseItems: readonly Item[], draftItems: readonly Item[]): boolean {
  const wornOf = (items: readonly Item[]) =>
    items
      .map((item) => `${item.wornSlot?.key ?? ""}:${item.name}`)
      .filter((entry) => !entry.startsWith(":"))
      .sort()
      .join("|");
  return wornOf(baseItems) !== wornOf(draftItems);
}

/** 走一步：落进攒下的计划并推进顺位。 */
export function advanceTurn(data: MockGameData, arrived: MockGameData | null = null): MockGameData {
  const order = data.order;
  const next = order?.nextActors[0] ?? null;
  if (order === null || next === null) {
    return data;
  }
  if (arrived !== null) {
    return arrived;
  }
  return { ...data, order: advance(order, next.actorId) };
}

/** 确认换装：净差量事件、属性与新外观一次对齐。 */
export function commitWear(
  data: MockGameData,
  draftItems: readonly Item[],
  appearances: MockAppearances,
): MockGameData {
  const { view } = data;
  const name = view.viewer.name;
  const events: WearEvent[] = [];
  for (const slot of ["weapon", "armor", "accessory"] as const) {
    const before = view.viewer.items.find((item) => item.wornSlot?.key === slot);
    const after = draftItems.find((item) => item.wornSlot?.key === slot);
    if (before?.name === after?.name) {
      continue;
    }
    if (after === undefined) {
      if (before !== undefined) {
        events.push({
          kind: "unequip",
          content: `${name}卸下了${before.name}（${before.wornSlot?.label ?? slot}）。`,
        });
      }
      continue;
    }
    const clause =
      before === undefined
        ? `穿上了${after.name}（${after.wornSlot?.label ?? slot}）`
        : `穿上了${after.name}（${after.wornSlot?.label ?? slot}），换下了${before.name}`;
    events.push({ kind: "equip", content: `${name}${clause}。` });
  }
  const added = localMessages(data, events);
  const items = [...draftItems];
  const finals = finalsOf(items, view.viewer.stats);
  const formatted = items.some((item) => item.wornSlot !== undefined);
  const appearance = formatted ? appearances.dressed : appearances.bare;
  return {
    order: data.order,
    history: [...data.history, ...added],
    view: {
      ...view,
      messageCursor: view.messageCursor + added.length,
      viewer: { ...view.viewer, items, finals, appearance },
      stage: {
        ...view.stage,
        actors: view.stage.actors.map((actor) =>
          actor.self ? { ...actor, appearance, sheet: { ...actor.sheet, items, finals } } : actor,
        ),
      },
    },
  };
}

/**
 * 拾起：锚点上少一件，背包里多一件，事件流记一条。
 *
 * 与引擎同一步（服务端 `actions/pickup.ts`）：不烧回合、不动外观——回合由播放键推。
 */
export function pickupItem(
  data: MockGameData,
  anchorLabel: string,
  itemName: string,
): MockGameData {
  const { view } = data;
  const anchor = view.stage.anchors.find((entry) => entry.label === anchorLabel);
  const item = anchor?.items.find((entry) => entry.name === itemName);
  if (anchor === undefined || item === undefined) {
    return data;
  }
  const added = localMessages(data, [
    { kind: "pickup", content: `${view.viewer.name}从${anchor.label}上拾取了${item.name}。` },
  ]);
  return {
    ...data,
    history: [...data.history, ...added],
    view: {
      ...view,
      messageCursor: view.messageCursor + added.length,
      viewer: { ...view.viewer, items: [...view.viewer.items, item] },
      stage: {
        ...view.stage,
        actors: view.stage.actors.map((actor) =>
          actor.self
            ? { ...actor, sheet: { ...actor.sheet, items: [...actor.sheet.items, item] } }
            : actor,
        ),
        anchors: view.stage.anchors.map((entry) =>
          entry.key === anchor.key
            ? { ...entry, items: entry.items.filter((other) => other.name !== itemName) }
            : entry,
        ),
      },
    },
  };
}

/** 页面读的那份动作清单：按当前快照的穿戴切。 */
export function mockActions(data: MockGameData, actions: MockActionLists): ViewerAction[] {
  return actionsOf(data.view.viewer.items, actions);
}

/**
 * 把 `target`（地址）记成 `name`：写一条称呼，再按地址规则重算卡面上的标题与引用。
 *
 * 与引擎同一套规则：称呼在本舞台唯一才是地址，撞了就退回编号（`docs/naming.md`）。
 */
export function recognize(data: MockGameData, target: string, name: string): MockGameData {
  const { view } = data;
  const { stage } = view;
  const actor = stage.actors.find((entry) => entry.token === target);
  if (actor === undefined || actor.self) {
    return data;
  }
  const row: ViewerName = {
    name,
    token: handleOf(actor, view.names),
    form: actor.form,
    source: "self",
    learnedAt: stage.name,
  };
  const names = upsertName(view.names, row);
  return {
    ...data,
    view: { ...view, names, stage: { ...stage, actors: readdressed(stage.actors, names) } },
  };
}

/** 签名编号：认过之后地址就是称呼了，编号只能从称呼账里取回来。 */
function handleOf(actor: StageActor, names: readonly ViewerName[]): string {
  if (actor.token.startsWith("#")) {
    return actor.token;
  }
  const row = names.find((entry) => entry.name === actor.token && entry.form === actor.form);
  return row?.token ?? actor.token;
}

/** 同一个编号再记一次是覆盖，不添第二行。 */
function upsertName(names: readonly ViewerName[], row: ViewerName): ViewerName[] {
  return names.some((entry) => entry.token === row.token)
    ? names.map((entry) => (entry.token === row.token ? row : entry))
    : [...names, row];
}

/** 重算在场者的地址：称呼唯一才是地址，否则编号当地址、称呼只当标题。 */
function readdressed(actors: readonly StageActor[], names: readonly ViewerName[]): StageActor[] {
  const calls = new Map<string, string>();
  for (const actor of actors) {
    if (actor.self) {
      continue;
    }
    const handle = handleOf(actor, names);
    const row = names.find((entry) => entry.token === handle);
    if (row !== undefined) {
      calls.set(handle, row.name);
    }
  }
  const taken = [...calls.values()];
  const count = (name: string) => taken.filter((entry) => entry === name).length;

  return actors.map((actor) => {
    if (actor.self) {
      return actor;
    }
    const handle = handleOf(actor, names);
    const call = calls.get(handle);
    if (call === undefined) {
      return actor;
    }
    return count(call) === 1
      ? { ...actor, token: call, name: call }
      : { ...actor, token: handle, name: call };
  });
}
