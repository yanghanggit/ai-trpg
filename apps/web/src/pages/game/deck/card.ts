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

/** `id` 带前缀，与道具名分开：同一个动作在一份清单里只有一条。 */
export type ActionCard = { type: "action"; id: string; action: ViewerAction };

/** `id` 带前缀，与道具名和动作 id 分开：同一条状态效果只有一张牌。 */
export type EffectCard = { type: "effect"; id: string; effect: ViewerStatusEffect };

export type Card = ItemCard | ActionCard | EffectCard;

export function itemCard(item: Item): ItemCard {
  return { type: "item", id: item.name, item };
}

export function actionCard(action: ViewerAction): ActionCard {
  return { type: "action", id: `action:${action.kind}`, action };
}

export function effectCard(effect: ViewerStatusEffect): EffectCard {
  return { type: "effect", id: `effect:${effect.key}`, effect };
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
  effects: readonly EffectCard[];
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
  effects: readonly ViewerStatusEffect[] = [],
): Cards {
  const itemCards = items.filter((item) => item.wornSlot === undefined).map(itemCard);
  const actionCards = actions.filter((action) => !UX_ACTION_KINDS.has(action.kind)).map(actionCard);
  const effectCards = sortedStatusEffects(effects).map(effectCard);
  const byId = new Map<string, Card>(itemCards.map((card) => [card.id, card]));
  for (const card of actionCards) {
    byId.set(card.id, card);
  }
  for (const card of effectCards) {
    byId.set(card.id, card);
  }
  return {
    items: itemCards,
    actions: actionCards,
    effects: effectCards,
    all: [...itemCards, ...actionCards, ...effectCards],
    pinned: [...actionCards, ...effectCards].map((card) => card.id),
    byId,
  };
}

/** 卡面的无障碍名字，与画面上那几行同一个说法：测试照它查牌。 */
export function cardLabel(card: Card): string {
  switch (card.type) {
    case "item":
      return `${card.item.kindLabel} ${card.item.name}`;
    case "action":
      return `动作 ${card.action.name}`;
    case "effect":
      return `状态效果 ${card.effect.name}`;
    default:
      return unhandledCard(card);
  }
}

/** 动作的单条来源，卡面、详情与「当前可用动作」共用一句。 */
export function actionSourceLabel(source: ViewerAction["sources"][number]): string {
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

/** 多来源并排写一句；没有来源时（旧数据）退回固有。 */
export function actionSourcesLabel(sources: ViewerAction["sources"]): string {
  return sources.length === 0 ? "固有" : sources.map(actionSourceLabel).join("、");
}

/** 来源标签带上该来源自己的上限；上限不分来源时只在多目标动作上出现。 */
export function actionSourceWithCapLabel(source: ViewerAction["sources"][number]): string {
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
    case "effect":
      return undefined;
    default:
      return unhandledCard(card);
  }
}

/** 漏了牌种分派时的编译期检查；运行到这儿只可能是数据坏了。 */
export function unhandledCard(card: never): never {
  throw new Error(`没实现的牌种：${(card as { type?: string }).type ?? "?"}`);
}
