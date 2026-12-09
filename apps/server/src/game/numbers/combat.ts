import type { Stats } from "../kernel/attributes";
import { GAMEPLAY_RULES, type GameplayRules } from "./rules";

/**
 * 属性到结算值的纯函数换算；只在结算期调用，结果不写回角色。
 *
 * 读库与快照归 `../settlement`。
 */

/** 受 `strengthAddsToAttack` 开关控制。 */
export function strengthToDamage(strength: number, rules: GameplayRules = GAMEPLAY_RULES): number {
  return rules.strengthAddsToAttack ? strength : 0;
}

/** 不读 `sources.damage`：角色自身不存终值。 */
export function actorDamage(sources: Stats, rules: GameplayRules = GAMEPLAY_RULES): number {
  return strengthToDamage(sources.strength, rules);
}

/** 词缀的 `{{attack}}` 引用这个值；肉搏用 `unarmedAttackPower`。 */
export function attackPower(
  sources: Stats,
  equipmentFinals: Stats,
  rules: GameplayRules = GAMEPLAY_RULES,
): number {
  return actorDamage(sources, rules) + equipmentFinals.damage;
}

/** 角色自身的 `block` 不参与。 */
export function guardPower(equipmentFinals: Stats): number {
  return equipmentFinals.block;
}

/** 不吃装备终值。 */
export function unarmedAttackPower(sources: Stats, rules: GameplayRules = GAMEPLAY_RULES): number {
  return actorDamage(sources, rules);
}

/** 唯一的减伤实现；每个动作调用一次，多个词缀的伤害先求和。 */
export function mitigatedDamage(attack: number, block: number): number {
  return Math.max(0, attack - block);
}
