import { RulePluginError } from "@ai-trpg/engine/plugins/registry";
import {
  GAMEPLAY_RULES,
  mitigateDamage,
  RULE_SLOTS,
  resolveGameplayRules,
} from "@ai-trpg/engine/rule-slots";
import { RULE_PLUGINS } from "@ai-trpg/engine/rule-slots/engine";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { EMPTY_STATS } from "@ai-trpg/engine/stats";
import { describe, expect, it } from "vitest";

describe("玩法规则表", () => {
  it("默认玩法规则都开着", () => {
    expect(GAMEPLAY_RULES).toEqual({
      strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: true } },
      turnOrder: { plugin: "agility-order", version: 1, params: { enabled: true } },
      actorDamage: { plugin: "actor-damage", version: 1, params: {} },
      block: { plugin: "equipment-block", version: 1, params: {} },
      hpCap: { plugin: "hp-cap", version: 1, params: { source: "effective" } },
      mitigation: { plugin: "subtract-block", version: 1, params: {} },
      statusEffectStats: {
        plugin: "status-effect-stats",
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
          statusEffectSources: true,
          actorFinals: true,
          wornFinals: true,
          instrumentFinals: true,
        },
      },
    });
  });
});

describe("规则槽目录", () => {
  it("每个槽都指向已注册插件，默认引用也用同一版本", () => {
    for (const [slot, key] of Object.entries(RULE_SLOTS)) {
      const plugin = RULE_PLUGINS[key][0];
      const ref = GAMEPLAY_RULES[slot as keyof typeof GAMEPLAY_RULES];
      expect(plugin.key).toBe(key);
      expect(ref.plugin).toBe(key);
      expect(ref.version).toBe(plugin.version);
    }
  });

  it("每个槽位都会校验引用", () => {
    for (const [slot, key] of Object.entries(RULE_SLOTS)) {
      expect(() =>
        resolveGameplayRules({
          [slot]: { plugin: `missing-${key}`, version: 1, params: {} },
        } as Partial<GameplayRules>),
      ).toThrow(RulePluginError);
    }
  });
});

describe("减伤插件", () => {
  it("只在 0 处截断", () => {
    expect(mitigateDamage(10, { ...EMPTY_STATS, block: 5 }, GAMEPLAY_RULES.mitigation)).toBe(5);
    expect(mitigateDamage(3, { ...EMPTY_STATS, block: 5 }, GAMEPLAY_RULES.mitigation)).toBe(0);
  });
});
