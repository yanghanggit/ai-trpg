import type { GameplayRules } from "../rule-slots/gameplay-rules";
import type { Stats } from "../stats";

export type AffixTrigger = "strike" | "cleave" | "use" | "fit";

/** 静态词缀插件读取的角色事实；都是结算期终值或当前状态。 */
export type AffixActorFacts = Readonly<{
  stats: Stats;
  hp: number;
  concealed: boolean;
  deathDeclared: boolean;
}>;

export type AffixPluginContext = Readonly<{
  trigger: AffixTrigger;
  initiator: AffixActorFacts;
  affected?: AffixActorFacts;
  item: Readonly<{ stats: Stats }>;
  affix: Readonly<{ stats: Stats }>;
  rules: GameplayRules;
  ambush: boolean;
}>;

export type AffixPluginResult = { status: "inactive" } | { status: "active"; damageAmount: number };
