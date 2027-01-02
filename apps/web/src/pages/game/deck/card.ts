/**
 * 手牌与牌库的牌：牌种 + 它自己那份数据。行（`deck.rows`）里只有 `id`。
 *
 * 显示在 `CardFace`，点开在 `useSheets.sheetOfCard`：两处都按牌种分派，
 * 漏一处就编译不过（见 `unhandledCard`）。
 */
import type { ViewerAction } from "../../../features/games/useAvailableActions";
import type { GameView } from "../../../features/games/useGameView";
import { sortedStatusEffects, type ViewerStatusEffect } from "../actors/statusEffect";
import type { DeckCard } from "./deck";

type Item = GameView["viewer"]["items"][number];

type Slot = NonNullable<Item["wearableSlot"]>;

/** `id` 用名字：道具名按定义唯一，同一作用域同 `key` 只有一行（见 `docs/items.md`）。 */
export type ItemCard = { type: "item"; id: string; item: Item };

export type ActionSource = ViewerAction["sources"][number];

/** `id` 带前缀与来源：同一动作的每个来源各占一张牌。 */
export type ActionCard = {
  type: "action";
  id: string;
  action: ViewerAction;
  source: ActionSource;
};

/** `id` 带前缀，与道具名和动作 id 分开：同一条状态效果只有一张牌。 */
export type StatusEffectCard = {
  type: "statusEffect";
  id: string;
  statusEffect: ViewerStatusEffect;
};

export type Card = ItemCard | ActionCard | StatusEffectCard;

export function itemCard(item: Item): ItemCard {
  return { type: "item", id: item.name, item };
}

/** 固有来源的固定 key；道具来源由序号与槽位决定。 */
export const INNATE_SOURCE_KEY = "innate";

export function actionSourceKey(source: ActionSource): string {
  switch (source.kind) {
    case "innate":
      return INNATE_SOURCE_KEY;
    case "slot":
      return `slot:${source.slot}:${source.itemSeq}`;
    case "held":
      return `held:${source.itemSeq}`;
  }
}

/** 来源列表为空时按固有处理；其余按清单顺序展开。 */
export function actionSourcesOf(action: ViewerAction): readonly ActionSource[] {
  return action.sources.length === 0 ? [{ kind: "innate" }] : action.sources;
}

export function actionSourceOf(action: ViewerAction, sourceKey: string): ActionSource | undefined {
  return actionSourcesOf(action).find((source) => actionSourceKey(source) === sourceKey);
}

export function actionCard(action: ViewerAction, source: ActionSource): ActionCard {
  return {
    type: "action",
    id: `action:${action.kind}:${actionSourceKey(source)}`,
    action,
    source,
  };
}

export function actionCardsOf(action: ViewerAction): ActionCard[] {
  return actionSourcesOf(action).map((source) => actionCard(action, source));
}

/** 清单里某一个来源实例的牌；找不到就是 `null`。 */
export function actionCardOf(
  actions: readonly ViewerAction[] | undefined,
  kind: ViewerAction["kind"],
  sourceKey: string,
): ActionCard | null {
  const action = actions?.find((entry) => entry.kind === kind);
  if (action === undefined) {
    return null;
  }
  const source = actionSourceOf(action, sourceKey);
  return source === undefined ? null : actionCard(action, source);
}

export function statusEffectCard(statusEffect: ViewerStatusEffect): StatusEffectCard {
  return { type: "statusEffect", id: `status-effect:${statusEffect.key}`, statusEffect };
}

/** 已有别的交互表达，不做成牌。 */
const UX_ACTION_KINDS: ReadonlySet<ViewerAction["kind"]> = new Set([
  // 移动是拖画布上的自己进卡槽。
  "move",
  // 空过是右下那颗圆键。
  "wait",
  // 穿脱是手牌拖到立绘区、身上的卡拖回手牌。
  "equip",
  "unequip",
]);

export type Cards = {
  /** 未穿着的道具牌。 */
  items: readonly DeckCard[];
  /** 动作牌：同样进整理，但只能待在第一行。 */
  actions: readonly ActionCard[];
  /** 状态效果牌：与动作牌一样进整理并钉在第一行，目前只能点开详情。 */
  statusEffects: readonly StatusEffectCard[];
  /** 进整理的全部牌：道具在前，动作牌与状态效果牌在后（新牌追加到第一行末尾的就是这个顺序）。 */
  all: readonly DeckCard[];
  /** 只能待在第一行的牌 id：交给 `useDeck` 的 `pinned`。 */
  pinned: readonly string[];
  byId: ReadonlyMap<string, Card>;
};

/** 未穿着的道具才进牌：身上那几件的明细在角色详情里。 */
export function cardsOf(
  items: readonly Item[],
  actions: readonly ViewerAction[] = [],
  statusEffects: readonly ViewerStatusEffect[] = [],
): Cards {
  const itemCards = items.filter((item) => item.wornSlot === undefined).map(itemCard);
  const actionCards = actions
    .filter((action) => !UX_ACTION_KINDS.has(action.kind))
    .flatMap((action) => actionCardsOf(action));
  const statusEffectCards = sortedStatusEffects(statusEffects).map(statusEffectCard);
  const byId = new Map<string, Card>(itemCards.map((card) => [card.id, card]));
  for (const card of actionCards) {
    byId.set(card.id, card);
  }
  for (const card of statusEffectCards) {
    byId.set(card.id, card);
  }
  return {
    items: itemCards,
    actions: actionCards,
    statusEffects: statusEffectCards,
    all: [...itemCards, ...actionCards, ...statusEffectCards],
    pinned: [...actionCards, ...statusEffectCards].map((card) => card.id),
    byId,
  };
}

/** 卡面的无障碍名字，与画面上那几行同一个说法：测试照它查牌。 */
export function cardLabel(card: Card): string {
  switch (card.type) {
    case "item":
      return `${card.item.kindLabel} ${card.item.name}`;
    case "action":
      return `动作 ${card.action.name} · ${actionSourceWithCapLabel(card.source)}`;
    case "statusEffect":
      return `状态效果 ${card.statusEffect.name}`;
    default:
      return unhandledCard(card);
  }
}

/** 动作的单条来源，卡面、详情与「当前可用动作」共用一句。 */
export function actionSourceLabel(source: ActionSource): string {
  switch (source.kind) {
    case "innate":
      return "固有";
    case "slot":
      // 槽位自己的名字：武器借出的动作就写「武器 · …」，不拿上位词「装备」代替。
      return `${source.slotLabel} · ${source.item}`;
    case "held":
      return `随身 · ${source.item}`;
  }
}

/** 多来源并排写一句；来源为空时写固有。 */
export function actionSourcesLabel(sources: readonly ActionSource[]): string {
  return sources.length === 0 ? "固有" : sources.map(actionSourceLabel).join("、");
}

/** 来源标签带上该来源自己的上限；上限不分来源时只在多目标动作上出现。 */
export function actionSourceWithCapLabel(source: ActionSource): string {
  const label = actionSourceLabel(source);
  return source.kind !== "innate" && source.maxTargets > 1
    ? `${label}（一次最多 ${source.maxTargets} 个）`
    : label;
}

/** 能穿才有槽：换装的唯一判据，不按大类猜。 */
export function wearableSlotOf(card: Card | null | undefined): Slot | undefined {
  if (card === null || card === undefined) {
    return undefined;
  }
  switch (card.type) {
    case "item":
      return card.item.wearableSlot;
    case "action":
    case "statusEffect":
      return undefined;
    default:
      return unhandledCard(card);
  }
}

/** 漏了牌种分派时的编译期检查；运行到这儿只可能是数据坏了。 */
export function unhandledCard(card: never): never {
  throw new Error(`没实现的牌种：${(card as { type?: string }).type ?? "?"}`);
}
