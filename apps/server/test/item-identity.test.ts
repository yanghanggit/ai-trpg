import { describe, expect, it } from "vitest";
import { itemKey, sameItem, sameItemClass } from "../src/game/persistence/item-identity";

const BASE = {
  key: "ash-bone",
  name: "灰烬骨片",
  look: "碎得只剩边角。",
  description: null,
  kind: "material" as const,
  seq: 3,
  count: 2,
  actorId: "actor-1",
  components: [],
  stats: {},
  maxTargets: 1,
  affixes: {},
  actions: [],
  participatesInAppearance: false,
};

describe("item instance identity", () => {
  it("identifies an item by seq alone", () => {
    expect(sameItem(BASE, { seq: 3 })).toBe(true);
    expect(sameItem(BASE, { seq: 9 })).toBe(false);
  });
});

describe("item class identity", () => {
  it("treats items with matching content attributes as the same class", () => {
    const another = { ...BASE, seq: 9, count: 7, actorId: "actor-2" };
    expect(sameItemClass(BASE, another)).toBe(true);
  });

  it("ignores components, seq, count and location", () => {
    const other = {
      ...BASE,
      seq: 9,
      count: 5,
      actorId: "actor-2",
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
    expect(sameItemClass(BASE, other)).toBe(true);
  });

  it("separates items whose content attributes differ", () => {
    expect(sameItemClass(BASE, { ...BASE, key: "ash-bone-copy" })).toBe(false);
    expect(sameItemClass(BASE, { ...BASE, name: "另一堆骨片" })).toBe(false);
    expect(sameItemClass(BASE, { ...BASE, look: "另一段描述。" })).toBe(false);
    expect(sameItemClass(BASE, { ...BASE, description: "来自北坡。" })).toBe(false);
    expect(sameItemClass(BASE, { ...BASE, kind: "special" })).toBe(false);
    expect(sameItemClass(BASE, { ...BASE, count: 1 })).toBe(true);
  });

  it("compares structured content fields by value", () => {
    const withStats = { ...BASE, stats: { damage: 2, block: 1 } };
    const reordered = { ...BASE, stats: { block: 1, damage: 2 } };
    expect(sameItemClass(withStats, reordered)).toBe(true);
    expect(sameItemClass(withStats, { ...BASE, stats: { damage: 2, block: 2 } })).toBe(false);
    expect(sameItemClass({ ...BASE, actions: ["strike"] }, { ...BASE, actions: ["cleave"] })).toBe(
      false,
    );
  });

  it("trims key whitespace and treats empty or missing keys alike", () => {
    expect(itemKey("  ash-bone  ")).toBe("ash-bone");
    expect(sameItemClass(BASE, { ...BASE, key: "  ash-bone " })).toBe(true);
    expect(itemKey("   ")).toBeNull();
    expect(sameItemClass({ ...BASE, key: null }, { ...BASE, key: "" })).toBe(true);
    expect(sameItemClass(BASE, { ...BASE, key: null })).toBe(false);
  });
});
