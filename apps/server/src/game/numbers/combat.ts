import type { Stats } from "../kernel/attributes";
import { attackPowerOf } from "./attack-power";
import { blockPowerOf } from "./equipment-block";
import { mitigateDamage } from "./mitigation";
import { GAMEPLAY_RULES, type GameplayRules } from "./rules";
import { strengthToDamage as evaluateStrengthDamage } from "./strength-damage";

/**
 * 属性到结算值的纯函数换算；只在结算期调用，结果不写回角色。
 *
 * 读库与快照归 `../settlement`。
 */

/** 角色源属性伤害；由 `strength-damage` 插件求值，不读 `sources.damage`。 */
export function actorDamage(sources: Stats, rules: GameplayRules = GAMEPLAY_RULES): number {
  return evaluateStrengthDamage(sources.strength, rules.strengthDamage);
}

/** 词缀的 `{{attack}}` 引用这个值；肉搏用 `unarmedAttackPower`。 */
export function attackPower(
  sources: Stats,
  equipmentFinals: Stats,
  rules: GameplayRules = GAMEPLAY_RULES,
): number {
  return attackPowerOf(
    "armed",
    actorDamage(sources, rules),
    equipmentFinals.damage,
    rules.attackPower,
  );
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
  return attackPowerOf("unarmed", actorDamage(sources, rules), 0, rules.attackPower);
}

/** 由 `subtract-block` 插件求值；每个动作调用一次，多个词缀的伤害先求和。 */
export function mitigatedDamage(
  attack: number,
  block: number,
  rules: GameplayRules = GAMEPLAY_RULES,
): number {
  return mitigateDamage(attack, block, rules.mitigation);
}
