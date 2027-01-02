import { RulePluginError } from "@ai-trpg/engine/plugins/registry";
import { GAMEPLAY_RULES } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { EMPTY_STATS, type Stats } from "@ai-trpg/engine/stats";
import { describe, expect, it } from "vitest";
import { toStatusEffect } from "../src/game/kernel/status-effects";
import { actorDamage, guardPower, sourceDamage } from "../src/game/values/combat";
import { effectiveFinalsOf, effectiveSourcesOf } from "../src/game/values/effective";
import { orderActors } from "../src/game/values/ordering";

/** 只改一条开关，其余沿用默认；用来断言「关掉后会变成什么」。 */
const withRules = (rules: Partial<GameplayRules>): GameplayRules => ({
  ...GAMEPLAY_RULES,
  ...rules,
});

const STRENGTH_OFF = withRules({
  strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: false } },
});
const ORDER_OFF = withRules({
  turnOrder: { plugin: "agility-order", version: 1, params: { enabled: false } },
});

const item = (seq: number, stats: Partial<Stats>) => ({
  seq,
  stats: { ...EMPTY_STATS, ...stats },
});

/** 一件在穿的武器 + 一件在穿的护甲，外加一件随身携带的道具。 */
const wearer = {
  stats: { ...EMPTY_STATS, maxHp: 12, strength: 3, agility: 4 },
  equipment: { weapon: 1, armor: 2 },
  statusEffects: [],
  items: [item(1, { damage: 2 }), item(2, { block: 3, agility: 1 }), item(3, { damage: 8 })],
};

describe("combat conversions", () => {
  it("力量 1:1 换算成源属性伤害，可整条关掉", () => {
    expect(sourceDamage({ ...EMPTY_STATS, strength: 7 })).toBe(7);
    expect(sourceDamage({ ...EMPTY_STATS, strength: 7 }, STRENGTH_OFF)).toBe(0);
    expect(() =>
      sourceDamage(
        { ...EMPTY_STATS, strength: 7 },
        withRules({ strengthDamage: { plugin: "missing", version: 1, params: {} } }),
      ),
    ).toThrow(RulePluginError);
    expect(() =>
      sourceDamage(
        { ...EMPTY_STATS, strength: 7 },
        withRules({
          strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: "yes" } },
        }),
      ),
    ).toThrow(RulePluginError);
    expect(sourceDamage({ ...EMPTY_STATS, strength: 3 }, GAMEPLAY_RULES)).toBe(3);
    expect(sourceDamage({ ...EMPTY_STATS, strength: 3 }, STRENGTH_OFF)).toBe(0);
    expect(sourceDamage({ ...EMPTY_STATS, damage: 9 }, GAMEPLAY_RULES)).toBe(0);
  });

  it("角色终值 damage = 源属性伤害 + 传入的终值；不读 sources.damage", () => {
    expect(
      actorDamage("armed", { ...EMPTY_STATS, strength: 3 }, { ...EMPTY_STATS, damage: 2 }),
    ).toBe(5);
    expect(actorDamage("armed", { ...EMPTY_STATS, damage: 9 }, { ...EMPTY_STATS, damage: 2 })).toBe(
      2,
    );
    expect(
      actorDamage(
        "armed",
        { ...EMPTY_STATS, strength: 3 },
        { ...EMPTY_STATS, damage: 2 },
        STRENGTH_OFF,
      ),
    ).toBe(2);
  });

  it("格挡取传入的终值块", () => {
    expect(guardPower(EMPTY_STATS, { ...EMPTY_STATS, block: 5 })).toBe(5);
    expect(guardPower(EMPTY_STATS, EMPTY_STATS)).toBe(0);
  });

  it("肉搏只吃源属性，不吃装备终值", () => {
    expect(
      actorDamage("unarmed", { ...EMPTY_STATS, strength: 2 }, { ...EMPTY_STATS, damage: 9 }),
    ).toBe(2);
    expect(actorDamage("unarmed", { ...EMPTY_STATS, damage: 9 }, EMPTY_STATS)).toBe(0);
  });
});

describe("source and final collection", () => {
  it("源属性现值只并穿戴中道具的源属性，终值与随身道具道具不进来", () => {
    expect(effectiveSourcesOf(wearer)).toEqual({
      ...EMPTY_STATS,
      maxHp: 12,
      strength: 3,
      agility: 5,
    });
  });

  it("终值块并进角色本体与穿戴中的 damage / block", () => {
    expect(effectiveFinalsOf(wearer)).toEqual({ ...EMPTY_STATS, damage: 2, block: 3 });
    const tough = { ...wearer, stats: { ...wearer.stats, block: 100 } };
    expect(effectiveFinalsOf(tough)).toEqual({ ...EMPTY_STATS, damage: 2, block: 103 });
  });

  it("本次动用的道具只算一次：在槽里走装备，在随身道具里补进来", () => {
    const torch = item(3, { damage: 8 });
    // 随身携带的道具被 `use`：补进终值。
    expect(effectiveFinalsOf(wearer, torch)).toEqual({ ...EMPTY_STATS, damage: 10, block: 3 });
    // 已经穿在身上的武器再传一次，不重复相加。
    expect(effectiveFinalsOf(wearer, item(1, { damage: 2 }))).toEqual({
      ...EMPTY_STATS,
      damage: 2,
      block: 3,
    });
  });

  it("悬空槽位不产生任何加成", () => {
    const dangling = {
      stats: { ...EMPTY_STATS, strength: 1 },
      equipment: { armor: 99 },
      statusEffects: [],
      items: [],
    };
    expect(effectiveSourcesOf(dangling)).toEqual({ ...EMPTY_STATS, strength: 1 });
    expect(effectiveFinalsOf(dangling)).toEqual(EMPTY_STATS);
  });

  it("来源归属由 source-pool 插件决定", () => {
    const noWorn = withRules({
      sourcePool: {
        plugin: "source-pool",
        version: 1,
        params: {
          actorSources: true,
          wornSources: false,
          statusEffectSources: true,
          actorFinals: true,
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
    expect(effectiveFinalsOf(wearer, undefined, noWorn.sourcePool)).toEqual(EMPTY_STATS);
    const tough = { ...wearer, stats: { ...wearer.stats, block: 7 } };
    expect(effectiveFinalsOf(tough, undefined, noWorn.sourcePool)).toEqual({
      ...EMPTY_STATS,
      block: 7,
    });
    expect(
      effectiveFinalsOf(
        tough,
        undefined,
        withRules({
          sourcePool: {
            plugin: "source-pool",
            version: 1,
            params: {
              actorSources: true,
              wornSources: false,
              statusEffectSources: true,
              actorFinals: false,
              wornFinals: false,
              instrumentFinals: false,
            },
          },
        }).sourcePool,
      ),
    ).toEqual(EMPTY_STATS);
  });

  it("状态效果是第四类来源：只并允许的源属性，终值不从这里流出", () => {
    const statusEffects = [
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
    const affected = { ...wearer, statusEffects };
    expect(effectiveSourcesOf(affected)).toEqual({
      ...EMPTY_STATS,
      maxHp: 12,
      strength: 1,
      agility: 4,
    });
    // 终值仍只来自角色本体与穿戴：效果不参与格挡与伤害。
    expect(effectiveFinalsOf(affected)).toEqual({ ...EMPTY_STATS, damage: 2, block: 3 });
    expect(actorDamage("armed", effectiveSourcesOf(affected), effectiveFinalsOf(affected))).toBe(3);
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

  /** 排序结果带整块属性：断言只读其中用到的敏捷。 */
  const orderedAgility = (ordered: ReturnType<typeof orderActors>) =>
    ordered.map(({ actorId, stats }) => ({ actorId, agility: stats.agility }));

  it("按敏捷现值降序，同值按实体序号升序", () => {
    expect(
      orderedAgility(
        orderActors([candidate("c", 3, 1, 5), candidate("a", 1, 1, 9), candidate("b", 2, 1, 5)]),
      ),
    ).toEqual([
      { actorId: "a", agility: 9 },
      { actorId: "b", agility: 5 },
      { actorId: "c", agility: 5 },
    ]);
  });

  it("敏捷取现值：穿戴与状态效果的加成参与排序", () => {
    const armored = {
      ...candidate("armored", 1, 1, 4),
      equipment: { armor: 2 },
      items: [item(2, { agility: 3 })],
    };
    const plain = candidate("plain", 2, 1, 6);
    // 本体 4 + 甲 3 = 7，压过本体的 6。
    expect(orderedAgility(orderActors([plain, armored]))).toEqual([
      { actorId: "armored", agility: 7 },
      { actorId: "plain", agility: 6 },
    ]);
  });

  it("死者不参与排序", () => {
    expect(
      orderedAgility(orderActors([candidate("alive", 1, 2, 1), candidate("corpse", 2, 0, 9)])),
    ).toEqual([{ actorId: "alive", agility: 1 }]);
  });

  it("关掉规则后只按实体序号，敏捷仍照实返回", () => {
    expect(
      orderedAgility(
        orderActors([candidate("slow", 2, 1, 1), candidate("fast", 1, 1, 9)], ORDER_OFF),
      ),
    ).toEqual([
      { actorId: "fast", agility: 9 },
      { actorId: "slow", agility: 1 },
    ]);
  });
});
