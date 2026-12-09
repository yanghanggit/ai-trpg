import { describe, expect, it } from "vitest";
import { gameViewFixtures } from "../../../test/gameViews";
import { cardLabel, cardsOf, itemCard, wearableSlotOf } from "./card";

const items = gameViewFixtures.active.viewer.items;
const plain = items.find((item) => item.wearableSlot === undefined);
const wearable = items.find((item) => item.wearableSlot !== undefined);
const worn = items.find((item) => item.wornSlot !== undefined);
if (plain === undefined || wearable === undefined || worn === undefined) {
  throw new Error("fixture 里缺一件能穿的、一件不能穿的、一件穿着中的道具");
}

describe("cardsOf", () => {
  it("只有未穿着的道具：穿着中的那件由角色详情摆，不在这里占位置", () => {
    const ids = cardsOf(items).list.map((card) => card.id);
    expect(ids).not.toContain(worn.name);
    expect(ids).toHaveLength(items.filter((item) => item.wornSlot === undefined).length);
  });

  it("id 就是道具名：行里存的就是它", () => {
    expect(itemCard(plain).id).toBe(plain.name);
  });

  it("按 id 索引：行里的 id 取回的是同一张牌", () => {
    const cards = cardsOf(items);
    for (const card of cards.list) {
      expect(cards.byId.get(card.id)).toBe(card);
    }
  });
});

describe("cardLabel", () => {
  it("类别 + 名字：卡面上那两行，也是无障碍名字", () => {
    expect(cardLabel(itemCard(plain))).toBe(`${plain.kindLabel} ${plain.name}`);
  });
});

describe("wearableSlotOf", () => {
  it("能穿给槽，不能穿给 undefined，没有这张牌也是 undefined", () => {
    expect(wearableSlotOf(itemCard(wearable))).toBe(wearable.wearableSlot);
    expect(wearableSlotOf(itemCard(plain))).toBeUndefined();
    expect(wearableSlotOf(null)).toBeUndefined();
    expect(wearableSlotOf(undefined)).toBeUndefined();
  });
});
