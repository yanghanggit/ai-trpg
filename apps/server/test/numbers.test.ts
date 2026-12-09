import { describe, expect, it } from "vitest";
import { GameError } from "../src/game/errors";
import { EMPTY_STATS, type Stats } from "../src/game/kernel/attributes";
import { toStatusEffect } from "../src/game/kernel/status-effects";
import {
  actorDamage,
  attackPower,
  effectiveSourcesOf,
  equipmentFinalsOf,
  GAMEPLAY_RULES,
  type GameplayRules,
  guardPower,
  mitigatedDamage,
  orderActors,
  unarmedAttackPower,
} from "../src/game/numbers";

/** 只改一条开关，其余沿用默认；用来断言「关掉后会变成什么」。 */
const withRules = (rules: Partial<GameplayRules>): GameplayRules => ({
  ...GAMEPLAY_RULES,
  ...rules,
});

const STRENGTH_OFF = withRules({
  strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: false } },
});
const ORDER_OFF = withRules({
  actionOrder: { plugin: "agility-order", version: 1, params: { enabled: false } },
});

const item = (name: string, stats: Partial<Stats>) => ({
  name,
  stats: { ...EMPTY_STATS, ...stats },
});

/** 一件在穿的武器 + 一件在穿的护甲，外加一件背包里的道具。 */
const wearer = {
  stats: { ...EMPTY_STATS, maxHp: 12, strength: 3, agility: 4 },
  equipment: { weapon: "短刃", armor: "铆钉甲" },
  statusEffects: [],
  items: [
    item("短刃", { damage: 2 }),
    item("铆钉甲", { block: 3, agility: 1 }),
    item("背包里的火把", { damage: 8 }),
  ],
};

describe("numbers rules", () => {
  it("默认玩法规则都开着", () => {
    expect(GAMEPLAY_RULES).toEqual({
      strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: true } },
      actionOrder: { plugin: "agility-order", version: 1, params: { enabled: true } },
      attackPower: { plugin: "attack-power", version: 1, params: {} },
      block: { plugin: "equipment-block", version: 1, params: {} },
      hpCap: { plugin: "hp-cap", version: 1, params: { source: "effective" } },
      mitigation: { plugin: "subtract-block", version: 1, params: {} },
      effectStats: {
        plugin: "effect-stats",
        version: 1,
        params: { keys: ["strength", "agility"] },
      },
      itemDamage: { plugin: "item-damage", version: 1, params: {} },
      sourcePool: {
        plugin: "source-pool",
        version: 1,
        params: {
          actorSources: true,
          wornSources: true,
          effectSources: true,
          wornFinals: true,
          instrumentFinals: true,
        },
      },
    });
  });
});

describe("combat conversions", () => {
  it("力量 1:1 换算成角色顺时的 damage，可整条关掉", () => {
    expect(actorDamage({ ...EMPTY_STATS, strength: 7 })).toBe(7);
    expect(actorDamage({ ...EMPTY_STATS, strength: 7 }, STRENGTH_OFF)).toBe(0);
    expect(() =>
      actorDamage(
        { ...EMPTY_STATS, strength: 7 },
        withRules({ strengthDamage: { plugin: "missing", version: 1, params: {} } }),
      ),
    ).toThrow(GameError);
    expect(() =>
      actorDamage(
        { ...EMPTY_STATS, strength: 7 },
        withRules({
          strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: "yes" } },
        }),
      ),
    ).toThrow(GameError);
    expect(actorDamage({ ...EMPTY_STATS, strength: 3 }, GAMEPLAY_RULES)).toBe(3);
    expect(actorDamage({ ...EMPTY_STATS, strength: 3 }, STRENGTH_OFF)).toBe(0);
    expect(actorDamage({ ...EMPTY_STATS, damage: 9 }, GAMEPLAY_RULES)).toBe(0);
  });

  it("攻击力 = 源属性现算 + 装备终值；角色自身带的 damage 不算数", () => {
    expect(attackPower({ ...EMPTY_STATS, strength: 3 }, { ...EMPTY_STATS, damage: 2 })).toBe(5);
    expect(attackPower({ ...EMPTY_STATS, damage: 9 }, { ...EMPTY_STATS, damage: 2 })).toBe(2);
    expect(
      attackPower({ ...EMPTY_STATS, strength: 3 }, { ...EMPTY_STATS, damage: 2 }, STRENGTH_OFF),
    ).toBe(2);
  });

  it("格挡只来自装备终值，角色自身的 block 不算数", () => {
    expect(guardPower(EMPTY_STATS, { ...EMPTY_STATS, block: 5 })).toBe(5);
    expect(guardPower(EMPTY_STATS, EMPTY_STATS)).toBe(0);
  });

  it("肉搏只吃源属性，不吃装备终值", () => {
    expect(unarmedAttackPower({ ...EMPTY_STATS, strength: 2 }, GAMEPLAY_RULES)).toBe(2);
    expect(unarmedAttackPower({ ...EMPTY_STATS, damage: 9 }, GAMEPLAY_RULES)).toBe(0);
  });

  it("减伤只在 0 处截断", () => {
    expect(mitigatedDamage(10, 5)).toBe(5);
    expect(mitigatedDamage(3, 5)).toBe(0);
  });
});

describe("source and final collection", () => {
  it("源属性现值只并穿戴中道具的源属性，终值与背包道具不进来", () => {
    expect(effectiveSourcesOf(wearer)).toEqual({
      ...EMPTY_STATS,
      maxHp: 12,
      strength: 3,
      agility: 5,
    });
  });

  it("装备终值只算穿戴中的 damage / block", () => {
    expect(equipmentFinalsOf(wearer)).toEqual({ ...EMPTY_STATS, damage: 2, block: 3 });
  });

  it("本次动用的道具只算一次：在槽里走装备，在背包里补进来", () => {
    const torch = item("背包里的火把", { damage: 8 });
    // 背包里的道具被 `use`：补进终值。
    expect(equipmentFinalsOf(wearer, torch)).toEqual({ ...EMPTY_STATS, damage: 10, block: 3 });
    // 已经穿在身上的武器再传一次，不重复相加。
    expect(equipmentFinalsOf(wearer, item("短刃", { damage: 2 }))).toEqual({
      ...EMPTY_STATS,
      damage: 2,
      block: 3,
    });
  });

  it("悬空槽位不产生任何加成", () => {
    const dangling = {
      stats: { ...EMPTY_STATS, strength: 1 },
      equipment: { armor: "已经不在背包里的甲" },
      statusEffects: [],
      items: [],
    };
    expect(effectiveSourcesOf(dangling)).toEqual({ ...EMPTY_STATS, strength: 1 });
    expect(equipmentFinalsOf(dangling)).toEqual(EMPTY_STATS);
  });

  it("来源归属由 source-pool 插件决定", () => {
    const noWorn = withRules({
      sourcePool: {
        plugin: "source-pool",
        version: 1,
        params: {
          actorSources: true,
          wornSources: false,
          effectSources: true,
          wornFinals: false,
          instrumentFinals: false,
        },
      },
    });
    expect(effectiveSourcesOf(wearer, undefined, noWorn.sourcePool)).toEqual({
      ...EMPTY_STATS,
      maxHp: 12,
      strength: 3,
      agility: 4,
    });
    expect(equipmentFinalsOf(wearer, undefined, noWorn.sourcePool)).toEqual(EMPTY_STATS);
  });

  it("状态效果是第四类来源：只并允许的源属性，终值不从这里流出", () => {
    const effects = [
      toStatusEffect({
        key: "hunger",
        name: "饥饿",
        content: "力气被抽走。",
        stats: { strength: -2 },
      }),
      // 内容校验会拒绝这些字段；这里故意绕过校验，确认聚合层自己也不会放它们出去。
      {
        key: "overreach",
        name: "越界",
        content: "不该生效的加成。",
        duration: -1,
        stats: { ...EMPTY_STATS, maxHp: 4, wisdom: 5, damage: 9, agility: -1 },
      },
    ];
    const effected = { ...wearer, statusEffects: effects };
    expect(effectiveSourcesOf(effected)).toEqual({
      ...EMPTY_STATS,
      maxHp: 12,
      strength: 1,
      agility: 4,
    });
    // 终值仍只来自穿戴：效果不参与格挡与武器伤害。
    expect(equipmentFinalsOf(effected)).toEqual({ ...EMPTY_STATS, damage: 2, block: 3 });
    expect(attackPower(effectiveSourcesOf(effected), equipmentFinalsOf(effected))).toBe(3);
  });
});

describe("action order", () => {
  /** 只写排序读得到的字段：身份、序号、生命与属性来源。 */
  const candidate = (id: string, seq: number, hp: number, agility: number) => ({
    id,
    seq,
    hp,
    stats: { ...EMPTY_STATS, agility },
    equipment: {},
    statusEffects: [],
    items: [],
  });

  it("按敏捷现值降序，同值按实体序号升序", () => {
    expect(
      orderActors([candidate("c", 3, 1, 5), candidate("a", 1, 1, 9), candidate("b", 2, 1, 5)]),
    ).toEqual([
      { actorId: "a", agility: 9 },
      { actorId: "b", agility: 5 },
      { actorId: "c", agility: 5 },
    ]);
  });

  it("敏捷取现值：穿戴与状态效果的加成参与排序", () => {
    const armored = {
      ...candidate("armored", 1, 1, 4),
      equipment: { armor: "铆钉甲" },
      items: [item("铆钉甲", { agility: 3 })],
    };
    const plain = candidate("plain", 2, 1, 6);
    // 本体 4 + 甲 3 = 7，压过本体的 6。
    expect(orderActors([plain, armored])).toEqual([
      { actorId: "armored", agility: 7 },
      { actorId: "plain", agility: 6 },
    ]);
  });

  it("死者不参与排序", () => {
    expect(orderActors([candidate("alive", 1, 2, 1), candidate("corpse", 2, 0, 9)])).toEqual([
      { actorId: "alive", agility: 1 },
    ]);
  });

  it("关掉规则后只按实体序号，敏捷仍照实返回", () => {
    expect(
      orderActors([candidate("slow", 2, 1, 1), candidate("fast", 1, 1, 9)], ORDER_OFF),
    ).toEqual([
      { actorId: "fast", agility: 9 },
      { actorId: "slow", agility: 1 },
    ]);
  });
});
