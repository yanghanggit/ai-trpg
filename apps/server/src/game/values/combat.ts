import {
  actorDamageOf,
  blockPowerOf,
  strengthToDamage as evaluateStrengthDamage,
  GAMEPLAY_RULES,
} from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import type { DamageMode } from "@ai-trpg/engine/rule-slots/plugins/actor-damage";
import { EMPTY_STATS, type Stats } from "@ai-trpg/engine/stats";

/**
 * 属性到结算值的纯函数换算；只在结算期调用，结果不写回角色。
 *
 * 读库与快照归 `../hit-settlement`。
 */

/** 源属性贡献的伤害；由 `strength-damage` 插件求值，不读 `sources.damage`。 */
export function sourceDamage(sources: Stats, rules: GameplayRules = GAMEPLAY_RULES): number {
  return evaluateStrengthDamage(sources, rules.strengthDamage);
}

/** 角色终值 damage：`mode` 决定是否计入装备终值；词缀的 `actor.damage` 引用这个值。 */
export function actorDamage(
  mode: DamageMode,
  sources: Stats,
  equipmentFinals: Stats,
  rules: GameplayRules = GAMEPLAY_RULES,
): number {
  return actorDamageOf(
    mode,
    sourceDamage(sources, rules),
    mode === "armed" ? equipmentFinals : EMPTY_STATS,
    rules.actorDamage,
  );
}

/** 终值块由角色本体、穿戴与本次动用道具合成；由 `equipment-block` 插件取值。 */
export function guardPower(
  sources: Stats,
  finals: Stats,
  rules: GameplayRules = GAMEPLAY_RULES,
): number {
  return blockPowerOf(sources, finals, rules.block);
}
