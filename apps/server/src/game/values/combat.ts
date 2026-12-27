import {
  attackPowerOf,
  blockPowerOf,
  strengthToDamage as evaluateStrengthDamage,
  GAMEPLAY_RULES,
} from "@ai-trpg/engine/rules";
import type { GameplayRules } from "@ai-trpg/engine/rules/gameplay-rules";
import { EMPTY_STATS, type Stats } from "@ai-trpg/engine/stats";

/**
 * 属性到结算值的纯函数换算；只在结算期调用，结果不写回角色。
 *
 * 读库与快照归 `../settlement`。
 */

/** 角色源属性伤害；由 `strength-damage` 插件求值，不读 `sources.damage`。 */
export function actorDamage(sources: Stats, rules: GameplayRules = GAMEPLAY_RULES): number {
  return evaluateStrengthDamage(sources, rules.strengthDamage);
}

/** 词缀的 `{{attack}}` 引用这个值；肉搏用 `unarmedAttackPower`。 */
export function attackPower(
  sources: Stats,
  equipmentFinals: Stats,
  rules: GameplayRules = GAMEPLAY_RULES,
): number {
  return attackPowerOf("armed", actorDamage(sources, rules), equipmentFinals, rules.attackPower);
}

/** 由 `equipment-block` 插件求值。 */
export function guardPower(
  sources: Stats,
  equipmentFinals: Stats,
  rules: GameplayRules = GAMEPLAY_RULES,
): number {
  return blockPowerOf(sources, equipmentFinals, rules.block);
}

/** 肉搏只吃源属性，不吃装备终值。 */
export function unarmedAttackPower(sources: Stats, rules: GameplayRules = GAMEPLAY_RULES): number {
  return attackPowerOf("unarmed", actorDamage(sources, rules), EMPTY_STATS, rules.attackPower);
}
