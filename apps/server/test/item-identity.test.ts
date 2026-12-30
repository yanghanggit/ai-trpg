import { describe, expect, it } from "vitest";
import { itemKey, sameItem } from "../src/game/persistence/item-identity";

const BASE = {
  key: "ash-bone",
  name: "灰烬骨片",
  look: "碎得只剩边角。",
  kind: "material",
  seq: 3,
  count: 2,
  actorId: "actor-1",
  components: [],
};

describe("item identity", () => {
  it("treats items with the same key as the same item", () => {
    expect(sameItem(BASE, { key: "ash-bone" })).toBe(true);
    // 名字、描述、数量、归属、序号、组合都不参与身份判定。
    const otherCopy = {
      ...BASE,
      seq: 9,
      count: 7,
      actorId: "actor-2",
      name: "另一堆骨片",
      components: [
        {
          key: "ash-flake",
          name: "灰烬薄片",
          look: "薄得像纸。",
          kind: "material" as const,
          components: [],
        },
      ],
    };
    expect(sameItem(BASE, otherCopy)).toBe(true);
  });

  it("separates items with different keys even when everything else matches", () => {
    expect(sameItem(BASE, { ...BASE, key: "ash-bone-copy" })).toBe(false);
    expect(sameItem(BASE, { ...BASE, key: "other-bone" })).toBe(false);
  });

  it("trims surrounding whitespace and treats empty or missing keys as not the same", () => {
    expect(itemKey("  ash-bone  ")).toBe("ash-bone");
    expect(sameItem(BASE, { key: "  ash-bone " })).toBe(true);
    expect(itemKey("   ")).toBeNull();
    expect(sameItem({ key: null }, { key: null })).toBe(false);
    expect(sameItem({ key: "" }, { key: "" })).toBe(false);
    expect(sameItem(BASE, { key: null })).toBe(false);
  });
});
