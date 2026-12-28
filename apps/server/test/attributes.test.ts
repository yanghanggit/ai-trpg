import {
  addStats,
  EMPTY_STATS,
  FINAL_STAT_KEYS,
  finalsOf,
  SOURCE_STAT_KEYS,
  STAT_KEYS,
  type Stats,
  sourcesOf,
  toStats,
} from "@ai-trpg/engine/stats";
import { statsSchema } from "@ai-trpg/engine/stats/schema";
import { describe, expect, it } from "vitest";
import { formatForm, isValidForm, resolveAppearance } from "../src/game/agents/appearance/form";
import { toItemState } from "../src/game/item-state/project";
import { equippedSlotOf } from "../src/game/item-state/slots";
import { actorDamage, guardPower, sourceDamage } from "../src/game/values/combat";
import { effectiveSourcesOf, equipmentFinalsOf } from "../src/game/values/effective";

const ROW = {
  id: "item-1",
  seq: 1,
  name: "测试道具",
  look: "测试外观",
  description: "测试描述",
  count: 1,
};

describe("stats", () => {
  it("归一化：缺失字段补 0，未知字段被丢弃", () => {
    expect(toStats(undefined)).toEqual(EMPTY_STATS);
    expect(toStats({ damage: 7 })).toEqual({ ...EMPTY_STATS, damage: 7 });
    const withUnknown = { maxHp: 10, hp: 3 } as unknown as Partial<typeof EMPTY_STATS>;
    expect(toStats(withUnknown)).toEqual({ ...EMPTY_STATS, maxHp: 10 });
  });

  it("内容校验拒绝未知字段，省略字段补 0", () => {
    expect(statsSchema.parse({ strength: 3 })).toEqual({ ...EMPTY_STATS, strength: 3 });
    expect(statsSchema.safeParse({ strength: 3, hp: 9 }).success).toBe(false);
  });

  it("源属性与终值按 key 表过滤，新增字段不会漏", () => {
    const all = Object.fromEntries(STAT_KEYS.map((key) => [key, 1])) as Stats;
    expect(sourcesOf(all)).toEqual(
      addStats(Object.fromEntries(SOURCE_STAT_KEYS.map((key) => [key, 1]))),
    );
    expect(finalsOf(all)).toEqual(
      addStats(Object.fromEntries(FINAL_STAT_KEYS.map((key) => [key, 1]))),
    );
  });

  it("逐字段相加：装备加成与本体属性走同一条规则", () => {
    // 六个字段都走同一条加法规则；是否参与结算由换算层决定，不靠这里区分。
    expect(addStats({ strength: 5 }, { damage: 3 }, undefined)).toEqual({
      ...EMPTY_STATS,
      strength: 5,
      damage: 3,
    });
    expect(addStats({ maxHp: 10, wisdom: 2 }, { maxHp: 4 }, { block: 1, agility: 3 })).toEqual({
      ...EMPTY_STATS,
      maxHp: 14,
      wisdom: 2,
      agility: 3,
      block: 1,
    });
    expect(addStats()).toEqual(EMPTY_STATS);
  });

  it("结算期才换算伤害与格挡，属性本身不落成面板值", () => {
    // 本期换算取相等：力量 1:1 进伤害；格挡只来自装备终值。
    expect(sourceDamage({ ...EMPTY_STATS, strength: 7 })).toBe(7);
    // 角色自己带 damage / block 也不参与：它们不是角色身上的输入。
    const wearer = {
      stats: { ...EMPTY_STATS, strength: 3, damage: 4, block: 5 },
      equipment: { weapon: 1 },
      statusEffects: [],
      items: [{ seq: 1, stats: { ...EMPTY_STATS, damage: 2 } }],
    };
    expect(actorDamage("armed", effectiveSourcesOf(wearer), equipmentFinalsOf(wearer))).toBe(5);
    expect(guardPower(effectiveSourcesOf(wearer), equipmentFinalsOf(wearer))).toBe(0);
  });
});

describe("item state", () => {
  it("所有道具都携带归一化后的完整属性", () => {
    const item = toItemState({
      ...ROW,
      kind: "weapon",
      stats: toStats({ damage: 7, block: 1 }),
    });
    expect(item).toMatchObject({
      id: "item-1",
      name: "测试道具",
      look: "测试外观",
      description: "测试描述",
      kind: "weapon",
      count: 1,
      stats: { damage: 7, block: 1 },
    });
    expect("damage" in item).toBe(false);
    expect("block" in item).toBe(false);
  });

  it("narrows every registered item kind", () => {
    for (const kind of ["weapon", "armor", "accessory", "consumable", "valuable"] as const) {
      expect(toItemState({ ...ROW, kind, stats: EMPTY_STATS }).kind).toBe(kind);
    }
  });

  it("非战斗道具同样有 stats，只是全为 0", () => {
    const key = toItemState({ ...ROW, kind: "accessory", stats: toStats(undefined) });
    expect(key.stats).toEqual(EMPTY_STATS);
    expect("equipped" in key).toBe(false);
  });
});

describe("equipment index", () => {
  it("按道具名定位槽位，没穿戴时没有槽位", () => {
    expect(equippedSlotOf({ weapon: 1, armor: 2 }, 1)).toBe("weapon");
    expect(equippedSlotOf({ weapon: 1 }, 2)).toBeUndefined();
    expect(equippedSlotOf({}, 1)).toBeUndefined();
  });
});

describe("form", () => {
  const form = formatForm("人类", "皮肤灰白，关节干涩。");

  it("requires the race:description shape", () => {
    expect(formatForm("人类", "皮肤灰白，关节干涩。")).toBe(form);
    expect(isValidForm(form)).toBe(true);
    expect(isValidForm("人类:皮肤灰白")).toBe(true);
    expect(isValidForm("[人类]:皮肤灰白")).toBe(false);
    expect(isValidForm("人类 皮肤灰白")).toBe(false);
    expect(isValidForm("人类: 皮肤灰白")).toBe(false);
  });

  it("prefers explicit appearance and falls back to the form", () => {
    expect(resolveAppearance({ form, appearance: "披着旧斗篷。" })).toBe("披着旧斗篷。");
    expect(resolveAppearance({ form, appearance: "  " })).toBe(form);
    expect(resolveAppearance({ form })).toBe(form);
  });
});
