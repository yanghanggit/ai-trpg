import type { Stats } from "../kernel/attributes";
import type { GameplayRules } from "../kernel/gameplay-rules";
import { GAMEPLAY_RULES } from "../rules";
import type { AttackMode } from "../rules/attack-power";
import { effectStatKeysOf } from "../rules/effect-stats";
import { maxHpOf } from "../rules/hp-cap";
import { attackPower, guardPower, unarmedAttackPower } from "./combat";
import { sourcePoolOf, type Wearable, type Wearer } from "./effective";

export type { AttackMode };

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
