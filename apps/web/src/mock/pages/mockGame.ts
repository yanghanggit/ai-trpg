import { selfLabelOf } from "../../features/games/actorName";
import { stageContainerLabel } from "../../features/games/stageContainer";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import type { Round } from "../../features/round/useRound";
import type { DraftPickup } from "../../features/turns/turnDraft";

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

/** 一局的全部数据：投影、回合顺位、事件流，换装与播放都只换这一份。 */
export type MockGameData = {
  view: GameView;
  round: Round | null;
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

/** 把某个槽让给这件：同槽原有的那件摘掉穿戴标记（它仍留在随身道具里）。 */
function wearInSlot(items: readonly Item[], item: Item): Item[] {
  const slot = item.wearableSlot?.key;
  return items.map((entry) => {
    if (entry.itemSeq === item.itemSeq) {
      return wornMark(entry);
    }
    return slot !== undefined && entry.wornSlot?.key === slot
      ? (({ wornSlot: _dropped, ...rest }) => rest)(entry)
      : entry;
  });
}

function withoutWorn(items: readonly Item[], itemSeq: number): Item[] {
  return items.map((entry) =>
    entry.itemSeq === itemSeq ? (({ wornSlot: _dropped, ...rest }) => rest)(entry) : entry,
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

/** 回合顺位口径照服务端：名单 = 每条车道第一个还没走过账的槽位；mock 只有一条线。 */
function nextOf(round: Round): Round["nextActors"] {
  const at = round.slots.find((slot) => !slot.acted);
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
 * 每个槽位都走过 = 这一轮走完，world 也收过轮了。真实客户端接下来会删掉这一条、开下一轮；
 * mock 没有服务端，就地重开一轮（故事是连续演下去的，不是演到收轮就停）。
 */
function advance(round: Round, actorId: string): Round {
  const marked = round.slots.map((slot) =>
    slot.actorId === actorId ? { ...slot, acted: true, empty: false } : slot,
  );
  const rolled =
    marked.length > 0 && marked.every((slot) => slot.acted)
      ? {
          ...round,
          slots: marked.map((slot) => ({ ...slot, acted: false, empty: false })),
          turnClock: round.turnClock + 1,
          roundClock: round.roundClock + 1,
        }
      : { ...round, slots: marked, turnClock: round.turnClock + 1 };
  return {
    ...rolled,
    nextActors: nextOf(rolled),
    worldTurnPending: false,
  };
}

export type MockEventInput = {
  kind: string;
  content: string;
  sourceActorId?: string | null;
  targetActorId?: string | null;
  stageId?: string | null;
  payload?: GameMessage["payload"];
};

export type MockEventOptions = {
  /** 缺省为当前回合时刻的下一刻。 */
  turnClock?: number;
  sourceActorId?: string | null;
  stageId?: string | null;
};

/** 造一批落在同一刻的事件；序号接在现有历史之后。 */
export function localMessages(
  data: MockGameData,
  events: readonly MockEventInput[],
  options: MockEventOptions = {},
): GameMessage[] {
  const first = (data.history.at(-1)?.sequence ?? 0) + 1;
  const turnClock = options.turnClock ?? (data.round?.turnClock ?? 0) + 1;
  const defaultSource =
    options.sourceActorId === undefined ? data.view.viewer.actorId : options.sourceActorId;
  const defaultStage = options.stageId === undefined ? data.view.stage.id : options.stageId;
  return events.map((event, index) => ({
    id: `local-${first + index}`,
    sequence: first + index,
    turnClock,
    kind: event.kind,
    stageId: event.stageId === undefined ? defaultStage : event.stageId,
    sourceActorId: event.sourceActorId === undefined ? defaultSource : event.sourceActorId,
    targetActorId: event.targetActorId ?? null,
    payload: event.payload ?? {},
    content: event.content,
    createdAt: new Date().toISOString(),
  }));
}

export function appendEvents(
  data: MockGameData,
  events: readonly MockEventInput[],
  options: MockEventOptions = {},
): MockGameData {
  const added = localMessages(data, events, options);
  if (added.length === 0) {
    return data;
  }
  return {
    ...data,
    history: [...data.history, ...added],
    view: { ...data.view, messageCursor: data.view.messageCursor + added.length },
  };
}

/** 模拟作业等待：测试为 0，浏览器留可见延迟。 */
export const MOCK_JOB_DELAY_MS = import.meta.env.MODE === "test" ? 0 : 220;

export function waitMockJob(delayMs = MOCK_JOB_DELAY_MS): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

/** 草稿上的一条换装命令；按道具序号改候选道具表。 */
export type WearDraftAction = { kind: "equip" | "unequip"; itemSeq: number };

/** 改不动时返回 null。 */
export function editWearItems(items: readonly Item[], action: WearDraftAction): Item[] | null {
  const item = items.find((entry) => entry.itemSeq === action.itemSeq);
  if (action.kind === "equip") {
    const slot = item?.wearableSlot;
    if (item === undefined || slot === undefined || item.wornSlot?.key === slot.key) {
      return null;
    }
    return wearInSlot(items, item);
  }
  if (item?.wornSlot === undefined) {
    return null;
  }
  return withoutWorn(items, action.itemSeq);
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

/** 模拟移动校验：本端通路必须存在且通着目标舞台。 */
export function moveTargetOf(
  data: MockGameData,
  move: { gateKey: string; stageId: string },
): string | null {
  const gate = data.view.stage.gates.find((entry) => entry.key === move.gateKey);
  const way = gate?.passages.find(
    (passage) => passage.stageId === move.stageId && passage.passage === "open",
  );
  return way === undefined ? null : way.stageId;
}

/** 走一步：落进攒下的计划并推进行动轮。 */
export function advanceTurn(data: MockGameData, arrived: MockGameData | null = null): MockGameData {
  const round = data.round;
  const next = round?.nextActors[0] ?? null;
  if (round === null || next === null) {
    return data;
  }
  if (arrived !== null) {
    return arrived;
  }
  return { ...data, round: advance(round, next.actorId) };
}

/** 确认换装：净差量的穿脱事件（先穿后脱）、属性与新外观一次对齐。 */
export function commitWear(
  data: MockGameData,
  draftItems: readonly Item[],
  appearances: MockAppearances,
): MockGameData {
  const { view } = data;
  const name = selfLabelOf(view);
  const slots = ["weapon", "armor", "accessory"] as const;
  const beforeOf = (slot: (typeof slots)[number]) =>
    view.viewer.items.find((item) => item.wornSlot?.key === slot);
  const afterOf = (slot: (typeof slots)[number]) =>
    draftItems.find((item) => item.wornSlot?.key === slot);
  const equipEvents = slots.flatMap((slot) => {
    const before = beforeOf(slot);
    const after = afterOf(slot);
    if (after === undefined || before?.name === after.name) {
      return [];
    }
    const label = after.wornSlot?.label ?? slot;
    const clause =
      before === undefined
        ? `穿上了${after.name}（${label}）`
        : `穿上了${after.name}（${label}），换下了${before.name}`;
    return [
      {
        kind: "equip",
        content: `${name}${clause}。`,
        payload: {
          slot,
          itemName: after.name,
          ...(before === undefined ? {} : { replacedItemName: before.name }),
        },
      },
    ];
  });
  const unequipEvents = slots.flatMap((slot) => {
    const before = beforeOf(slot);
    if (before === undefined || afterOf(slot) !== undefined) {
      return [];
    }
    return [
      {
        kind: "unequip",
        content: `${name}卸下了${before.name}（${before.wornSlot?.label ?? slot}）。`,
        payload: { slot, itemName: before.name },
      },
    ];
  });
  const items = [...draftItems];
  const finals = finalsOf(items, view.viewer.stats);
  const formatted = items.some((item) => item.wornSlot !== undefined);
  const appearance = formatted ? appearances.dressed : appearances.bare;
  const appearanceEvents =
    appearance === view.viewer.appearance
      ? []
      : [{ kind: "appearance", content: `${name}的可见外观变了：${appearance}` }];
  const withEvents = appendEvents(data, [...equipEvents, ...unequipEvents, ...appearanceEvents]);
  return {
    ...withEvents,
    view: {
      ...withEvents.view,
      viewer: { ...view.viewer, items, finals, appearance },
      stage: {
        ...withEvents.view.stage,
        actors: withEvents.view.stage.actors.map((actor) =>
          actor.self ? { ...actor, appearance, sheet: { ...actor.sheet, items, finals } } : actor,
        ),
      },
    },
  };
}

/**
 * 拾起：容器里少一件，随身道具里多一件，事件流记一条。
 *
 * 与引擎同一步（服务端 `actions/pickup.ts`）：只落拾取，不推进行动轮、不动外观——回合由播放键推。
 */
export function pickupItem(data: MockGameData, pickup: DraftPickup): MockGameData {
  const { view } = data;
  const container = view.stage[pickup.containerKind === "zone" ? "zones" : "gates"].find(
    (entry) => entry.name === pickup.containerName,
  );
  const item = container?.items.find((entry) => entry.itemSeq === pickup.itemSeq);
  if (container === undefined || item === undefined) {
    return data;
  }
  const withEvents = appendEvents(data, [
    {
      kind: "pickup",
      content: `${selfLabelOf(view)}从${stageContainerLabel(pickup.containerKind, pickup.containerName)}上拾取了${item.name}。`,
    },
  ]);
  return {
    ...withEvents,
    view: {
      ...withEvents.view,
      viewer: { ...withEvents.view.viewer, items: [...view.viewer.items, item] },
      stage: {
        ...withEvents.view.stage,
        actors: withEvents.view.stage.actors.map((actor) =>
          actor.self
            ? { ...actor, sheet: { ...actor.sheet, items: [...actor.sheet.items, item] } }
            : actor,
        ),
        zones: withEvents.view.stage.zones.map((entry) =>
          pickup.containerKind === "zone" && entry.key === container.key
            ? { ...entry, items: entry.items.filter((other) => other.itemSeq !== item.itemSeq) }
            : entry,
        ),
        gates: withEvents.view.stage.gates.map((entry) =>
          pickup.containerKind === "gate" && entry.key === container.key
            ? { ...entry, items: entry.items.filter((other) => other.itemSeq !== item.itemSeq) }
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
 * 把某个签名序号记成 `name`：写一条称呼，再按观察者视角重算展示名与是否未命名。
 *
 * 称呼唯一时是可用的展示名；撞名时仍保留称呼但标记 unnamed，展示层再用序号区分。
 */
export function recognize(
  data: MockGameData,
  targetSignatureSeq: number,
  name: string,
): MockGameData {
  const { view } = data;
  const { stage } = view;
  const actor = stage.actors.find((entry) => entry.signatureSeq === targetSignatureSeq);
  if (actor === undefined || actor.self) {
    return data;
  }
  const row: ViewerName = {
    name,
    note: "",
    signatureSeq: actor.signatureSeq,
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

/** 同一个签名序号再记一次是覆盖，不添第二行。 */
function upsertName(names: readonly ViewerName[], row: ViewerName): ViewerName[] {
  return names.some((entry) => entry.signatureSeq === row.signatureSeq)
    ? names.map((entry) => (entry.signatureSeq === row.signatureSeq ? row : entry))
    : [...names, row];
}

/** 重算在场者的展示名：称呼唯一才成为名字，否则未命名者；序号与外观不变。 */
function readdressed(actors: readonly StageActor[], names: readonly ViewerName[]): StageActor[] {
  const calls = new Map<number, string>();
  for (const actor of actors) {
    if (actor.self) {
      continue;
    }
    const row = names.find((entry) => entry.signatureSeq === actor.signatureSeq);
    if (row !== undefined) {
      calls.set(actor.signatureSeq, row.name);
    }
  }
  const taken = [...calls.values()];
  const count = (name: string) => taken.filter((entry) => entry === name).length;

  return actors.map((actor) => {
    if (actor.self) {
      return actor;
    }
    const call = calls.get(actor.signatureSeq);
    if (call === undefined) {
      return { ...actor, name: "未命名者", unnamed: true };
    }
    return count(call) === 1
      ? { ...actor, name: call, unnamed: false }
      : { ...actor, name: call, unnamed: true };
  });
}
