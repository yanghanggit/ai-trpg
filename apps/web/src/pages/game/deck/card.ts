import type { GameView } from "../../../features/games/useGameView";

type Item = GameView["viewer"]["items"][number];

type Slot = NonNullable<Item["wearableSlot"]>;

/**
 * 手牌与牌库里的「牌」：牌种 + 它自己那一份数据。
 *
 * 行（`deck.rows`）只存 `id`，「这张牌是什么、能干什么」全在这一层定：
 * 显示走 `CardFace`，操作走本文件与 `useSheets.sheetOfCard`（点开哪一层、
 * 能不能穿、拖起来带什么）。加一个牌种就是给 `Card` 多一个成员，
 * 然后让 tsc 把那几处分派补齐——它们各自带 `unhandledCardType`，漏一处就编译不过。
 *
 * 道具的 `id` 就是名字：同一作用域里同名并入一件（见 `docs/items.md`），
 * 名字因此在行里唯一。别的牌种没有名字，所以 id 与名字在这里就分开。
 */
export type ItemCard = { type: "item"; id: string; item: Item };

/** 牌种目前只有道具；这里是将来加动作牌的唯一入口。 */
export type Card = ItemCard;

/** 投影里的一件道具 → 一张牌。 */
export function itemCard(item: Item): ItemCard {
  return { type: "item", id: item.name, item };
}

/** 这一批牌：顺序表 + 按 id 的索引。行里存 id，画的时候按 id 取回整张牌。 */
export type Cards = {
  list: readonly Card[];
  byId: ReadonlyMap<string, Card>;
};

/**
 * 投影 → 这一批牌。
 *
 * 只有未穿着的道具：身上那几件的明细在角色详情里，不在这儿重复占一个位置。
 */
export function cardsOf(items: readonly Item[]): Cards {
  const list = items.filter((item) => item.wornSlot === undefined).map(itemCard);
  return { list, byId: new Map(list.map((card) => [card.id, card])) };
}

/**
 * 卡面上的无障碍名字：类别 + 名字，与画出来的那两行同一个说法。
 *
 * 名字也是「一个牌种一段」的地方：加牌种时除了 `CardFace` 还有这里。
 * 测试照它查牌，所以卡面上写什么这里就得一样。
 */
export function cardLabel(card: Card): string {
  switch (card.type) {
    case "item":
      return `${card.item.kindLabel} ${card.item.name}`;
    default:
      return unhandledCardType(card.type);
  }
}

/**
 * 这张牌能不能穿、该去哪个槽；穿不上（或不是能穿的东西）就是 `undefined`。
 *
 * 换装的判据只有这一个：投影里给了槽就是能穿，客户端不按大类猜。
 */
export function wearableSlotOf(card: Card | null | undefined): Slot | undefined {
  if (card === null || card === undefined) {
    return undefined;
  }
  switch (card.type) {
    case "item":
      return card.item.wearableSlot;
    default:
      return unhandledCardType(card.type);
  }
}

/**
 * 加牌种却没补上分派：`tsc` 会在调用处报错——判别的那个字段在 `default` 里只剩 `never`。
 *
 * 运行到这儿只可能是数据坏了，直接说出来，不默默画一张空卡。
 */
export function unhandledCardType(type: never): never {
  throw new Error(`没实现的牌种：${String(type)}`);
}
