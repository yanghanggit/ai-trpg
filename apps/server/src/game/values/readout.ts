import { effectStatKeysOf, GAMEPLAY_RULES, maxHpOf } from "@ai-trpg/engine/rules";
import type { GameplayRules } from "@ai-trpg/engine/rules/gameplay-rules";
import type { AttackMode } from "@ai-trpg/engine/rules/plugins/attack-power";
import type { Stats } from "@ai-trpg/engine/stats";
import { attackPower, guardPower, unarmedAttackPower } from "./combat";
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
  options: { mode?: AttackMode; instrument?: Wearable } = {},
): CombatReadout {
  const pool = sourcePoolOf(
    wearer,
    effectStatKeysOf(rules.effectStats),
    options.instrument,
    rules.sourcePool,
  );
  const sources = pool.sources;
  const mode = options.mode ?? "armed";
  const damage =
    mode === "unarmed"
      ? unarmedAttackPower(sources, rules)
      : attackPower(sources, pool.finals, rules);
  const block = guardPower(sources, pool.finals, rules);
  const maxHp = maxHpOf(wearer.stats, sources, rules.hpCap);
  return { sources, stats: { ...sources, maxHp, damage, block } };
}
