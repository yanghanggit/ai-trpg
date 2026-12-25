import { describe, expect, it } from "vitest";
import { itemKey, sameItem } from "../src/game/persistence/item-identity";

const BASE = {
  key: "cracked-blade",
  name: "裂齿短刃",
  description: "刃口崩了三处。",
  kind: "weapon",
  seq: 3,
  count: 2,
  actorId: "actor-1",
  source: null,
};

describe("item identity", () => {
  it("treats items with the same key as the same item", () => {
    expect(sameItem(BASE, { key: "cracked-blade" })).toBe(true);
    // 名字、描述、数量、归属、序号、来源都不参与身份判定。
    const otherCopy = {
      ...BASE,
      seq: 9,
      count: 7,
      actorId: "actor-2",
      name: "另一把短刃",
      source: "奥德里克",
    };
    expect(sameItem(BASE, otherCopy)).toBe(true);
  });

  it("separates items with different keys even when everything else matches", () => {
    expect(sameItem(BASE, { ...BASE, key: "cracked-blade-copy" })).toBe(false);
    expect(sameItem(BASE, { ...BASE, key: "other-blade" })).toBe(false);
  });

  it("trims surrounding whitespace and treats empty or missing keys as not the same", () => {
    expect(itemKey("  cracked-blade  ")).toBe("cracked-blade");
    expect(sameItem(BASE, { key: "  cracked-blade " })).toBe(true);
    expect(itemKey("   ")).toBeNull();
    expect(sameItem({ key: null }, { key: null })).toBe(false);
    expect(sameItem({ key: "" }, { key: "" })).toBe(false);
    expect(sameItem(BASE, { key: null })).toBe(false);
  });
});
