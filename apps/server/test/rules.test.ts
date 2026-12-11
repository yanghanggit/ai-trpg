import { describe, expect, it } from "vitest";
import { EMPTY_STATS } from "../src/game/kernel/attributes";
import { GAMEPLAY_RULES } from "../src/game/rules";
import { mitigateDamage } from "../src/game/rules/mitigation";

describe("玩法规则表", () => {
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

describe("减伤插件", () => {
  it("只在 0 处截断", () => {
    expect(mitigateDamage(10, { ...EMPTY_STATS, block: 5 }, GAMEPLAY_RULES.mitigation)).toBe(5);
    expect(mitigateDamage(3, { ...EMPTY_STATS, block: 5 }, GAMEPLAY_RULES.mitigation)).toBe(0);
  });
});
