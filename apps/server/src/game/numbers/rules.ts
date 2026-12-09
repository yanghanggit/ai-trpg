import { EFFECT_STAT_KEYS } from "../kernel/status-effects";
import type { PluginRef } from "../rule-plugins";
import { validateAgilityOrderRule } from "./agility-order";
import { validateAttackPowerRule } from "./attack-power";
import { validateEffectStatsRule } from "./effect-stats";
import { validateEquipmentBlockRule } from "./equipment-block";
import { validateHpCapRule } from "./hp-cap";
import { validateItemDamageRule } from "./item-damage";
import { validateMitigationRule } from "./mitigation";
import { validateSourcePoolRule } from "./source-pool";
import { validateStrengthDamageRule } from "./strength-damage";

/**
 * 玩法规则表：插件引用、默认值与进入时的校验都从这里出。
 */
export const GAMEPLAY_RULES = {
  strengthDamage: {
    plugin: "strength-damage",
    version: 1,
    params: { enabled: true },
  },
  actionOrder: {
    plugin: "agility-order",
    version: 1,
    params: { enabled: true },
  },
  attackPower: {
    plugin: "attack-power",
    version: 1,
    params: {},
  },
  block: {
    plugin: "equipment-block",
    version: 1,
    params: {},
  },
  hpCap: {
    plugin: "hp-cap",
    version: 1,
    params: { source: "effective" },
  },
  mitigation: {
    plugin: "subtract-block",
    version: 1,
    params: {},
  },
  effectStats: {
    plugin: "effect-stats",
    version: 1,
    params: { keys: EFFECT_STAT_KEYS },
  },
  itemDamage: {
    plugin: "item-damage",
    version: 1,
    params: {},
  },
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
} as const satisfies GameplayRules;

/** 可覆盖的规则表；测试按需覆盖单条。 */
export type GameplayRules = Readonly<{
  strengthDamage: PluginRef;
  actionOrder: PluginRef;
  attackPower: PluginRef;
  block: PluginRef;
  hpCap: PluginRef;
  mitigation: PluginRef;
  effectStats: PluginRef;
  itemDamage: PluginRef;
  sourcePool: PluginRef;
}>;

/** 合并默认值并校验插件；建局与结算共用同一入口。 */
export function resolveGameplayRules(overrides?: Partial<GameplayRules>): GameplayRules {
  const rules: GameplayRules = { ...GAMEPLAY_RULES, ...(overrides ?? {}) };
  validateStrengthDamageRule(rules.strengthDamage);
  validateAgilityOrderRule(rules.actionOrder);
  validateAttackPowerRule(rules.attackPower);
  validateEquipmentBlockRule(rules.block);
  validateHpCapRule(rules.hpCap);
  validateMitigationRule(rules.mitigation);
  validateEffectStatsRule(rules.effectStats);
  validateItemDamageRule(rules.itemDamage);
  validateSourcePoolRule(rules.sourcePool);
  return rules;
}
