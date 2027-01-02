import { GAMEPLAY_RULES, maxHpOf, statusEffectStatKeysOf } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import type { DamageMode } from "@ai-trpg/engine/rule-slots/plugins/actor-damage";
import type { Stats } from "@ai-trpg/engine/stats";
import { actorDamage, guardPower } from "./combat";
import { sourcePoolOf, type Wearable, type Wearer } from "./effective";

export type CombatReadout = Readonly<{
  /** 源属性现值：本体 + 穿戴 + 状态效果。 */
  sources: Stats;
  /** 结算期现值：`sources` 外加本局规则算出的 `damage` / `block` / `maxHp`。 */
  stats: Stats;
}>;

/** 属性现值的统一读数；伤害、格挡、上限都从这里出。 */
export function combatReadoutOf(
  wearer: Wearer,
  rules: GameplayRules = GAMEPLAY_RULES,
  options: { mode?: DamageMode; instrument?: Wearable } = {},
): CombatReadout {
  const pool = sourcePoolOf(
    wearer,
    statusEffectStatKeysOf(rules.statusEffectStats),
    options.instrument,
    rules.sourcePool,
  );
  const sources = pool.sources;
  const mode = options.mode ?? "armed";
  const damage = actorDamage(mode, sources, pool.finals, rules);
  const block = guardPower(sources, pool.finals, rules);
  const maxHp = maxHpOf(wearer.stats, sources, rules.hpCap);
  return { sources, stats: { ...sources, maxHp, damage, block } };
}
