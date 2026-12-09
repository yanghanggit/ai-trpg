import type { Stats } from "../kernel/attributes";
import { attackPower, guardPower, unarmedAttackPower } from "./combat";
import { effectStatKeysOf } from "./effect-stats";
import { sourcePoolOf, type Wearable, type Wearer } from "./effective";
import { maxHpOf } from "./hp-cap";
import { GAMEPLAY_RULES, type GameplayRules } from "./rules";

export type AttackMode = "armed" | "unarmed";

export type CombatReadout = Readonly<{
  sources: Stats;
  finals: Stats;
  damage: number;
  block: number;
  maxHp: number;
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
  const finals = pool.finals;
  const mode = options.mode ?? "armed";
  return {
    sources,
    finals,
    damage:
      mode === "unarmed" ? unarmedAttackPower(sources, rules) : attackPower(sources, finals, rules),
    block: guardPower(sources, finals, rules),
    maxHp: maxHpOf(wearer.stats.maxHp, sources, rules.hpCap),
  };
}
