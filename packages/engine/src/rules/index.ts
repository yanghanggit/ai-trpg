import type { PluginRef } from "../plugins";
import { EFFECT_STAT_KEYS, type StatKey, type Stats } from "../stats";
import { RULE_PLUGINS, ruleEngine } from "./engine";
import type { GameplayRules } from "./gameplay-rules";
import {
  type AgilityOrderCandidate,
  type AgilityOrderContext,
  agilityOrder,
  type OrderedActor,
} from "./plugins/agility-order";
import { type AttackMode, attackPower } from "./plugins/attack-power";
import { effectStats } from "./plugins/effect-stats";
import { equipmentBlock } from "./plugins/equipment-block";
import { hpCap } from "./plugins/hp-cap";
import { itemDamage } from "./plugins/item-damage";
import { subtractBlock } from "./plugins/mitigation";
import { type SourcePool, type SourcePoolContext, sourcePool } from "./plugins/source-pool";
import { strengthDamage } from "./plugins/strength-damage";

export type {
  AgilityOrderCandidate,
  AgilityOrderContext,
  AttackMode,
  GameplayRules,
  OrderedActor,
  SourcePool,
  SourcePoolContext,
};
export {
  agilityOrder,
  attackPower,
  effectStats,
  equipmentBlock,
  hpCap,
  itemDamage,
  RULE_PLUGINS,
  ruleEngine,
  sourcePool,
  strengthDamage,
  subtractBlock,
};

/** 槽位 → 插件 key：默认值与校验都从这一张表派生。 */
export const RULE_SLOTS = {
  strengthDamage: "strength-damage",
  actionOrder: "agility-order",
  attackPower: "attack-power",
  block: "equipment-block",
  hpCap: "hp-cap",
  mitigation: "subtract-block",
  effectStats: "effect-stats",
  itemDamage: "item-damage",
  sourcePool: "source-pool",
} as const satisfies Record<keyof GameplayRules, keyof typeof RULE_PLUGINS>;

/** 默认规则表；版本由插件定义生成。 */
export const GAMEPLAY_RULES = {
  strengthDamage: ruleEngine.defaultRef("strength-damage", { enabled: true }),
  actionOrder: ruleEngine.defaultRef("agility-order", { enabled: true }),
  attackPower: ruleEngine.defaultRef("attack-power", {}),
  block: ruleEngine.defaultRef("equipment-block", {}),
  hpCap: ruleEngine.defaultRef("hp-cap", { source: "effective" }),
  mitigation: ruleEngine.defaultRef("subtract-block", {}),
  effectStats: ruleEngine.defaultRef("effect-stats", { keys: [...EFFECT_STAT_KEYS] }),
  itemDamage: ruleEngine.defaultRef("item-damage", {}),
  sourcePool: ruleEngine.defaultRef("source-pool", {
    actorSources: true,
    wornSources: true,
    effectSources: true,
    wornFinals: true,
    instrumentFinals: true,
  }),
} as const satisfies GameplayRules;

/** 合并默认值并校验全部槽位；建局与结算共用同一入口。 */
export function resolveGameplayRules(overrides?: Partial<GameplayRules>): GameplayRules {
  const rules: GameplayRules = { ...GAMEPLAY_RULES, ...(overrides ?? {}) };
  for (const slot of Object.keys(RULE_SLOTS) as (keyof GameplayRules)[]) {
    ruleEngine.validate(RULE_SLOTS[slot], rules[slot]);
  }
  return rules;
}

/** 角色源属性伤害；`sources.damage` 不参与。 */
export function strengthToDamage(
  sources: Stats,
  rule: PluginRef = GAMEPLAY_RULES.strengthDamage,
): number {
  return ruleEngine.evaluate("strength-damage", rule, { sources });
}

/** `mode` 决定是否计入装备终值。 */
export function attackPowerOf(
  mode: AttackMode,
  actorDamage: number,
  equipmentFinals: Stats,
  rule: PluginRef = GAMEPLAY_RULES.attackPower,
): number {
  return ruleEngine.evaluate("attack-power", rule, { mode, actorDamage, equipmentFinals });
}

/** 格挡只来自装备终值。 */
export function blockPowerOf(
  sources: Stats,
  equipmentFinals: Stats,
  rule: PluginRef = GAMEPLAY_RULES.block,
): number {
  return ruleEngine.evaluate("equipment-block", rule, { sources, equipmentFinals });
}

export function maxHpOf(
  actor: Stats,
  effective: Stats,
  rule: PluginRef = GAMEPLAY_RULES.hpCap,
): number {
  return ruleEngine.evaluate("hp-cap", rule, { actor, effective });
}

/** `target` 是终值块。 */
export function mitigateDamage(
  attack: number,
  target: Stats,
  rule: PluginRef = GAMEPLAY_RULES.mitigation,
): number {
  return ruleEngine.evaluate("subtract-block", rule, { attack, target });
}

/** 本局允许状态效果调整的属性。 */
export function effectStatKeysOf(rule: PluginRef = GAMEPLAY_RULES.effectStats): readonly StatKey[] {
  return ruleEngine.evaluate("effect-stats", rule, {});
}

/** 一件道具的伤害终值原值。 */
export function itemDamageOf(item: Stats, rule: PluginRef = GAMEPLAY_RULES.itemDamage): number {
  return ruleEngine.evaluate("item-damage", rule, { item });
}

/** 把角色、穿戴与本次动用道具聚合成源属性与终值。 */
export function resolveSourcePool(
  context: SourcePoolContext,
  rule: PluginRef = GAMEPLAY_RULES.sourcePool,
): SourcePool {
  return ruleEngine.evaluate("source-pool", rule, context);
}

/** 按本局顺位口径排序。 */
export function orderActorsWith(
  context: AgilityOrderContext,
  rule: PluginRef = GAMEPLAY_RULES.actionOrder,
): readonly OrderedActor[] {
  return ruleEngine.evaluate("agility-order", rule, context);
}
