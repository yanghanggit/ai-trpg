import type { PluginRef } from "../plugins/types";

/** 玩法规则的槽清单，被持久化契约与运行时状态共用；默认值与校验归 `./index`。 */
export type GameplayRules = Readonly<{
  strengthDamage: PluginRef;
  turnOrder: PluginRef;
  actorDamage: PluginRef;
  block: PluginRef;
  hpCap: PluginRef;
  mitigation: PluginRef;
  statusEffectStats: PluginRef;
  itemDamage: PluginRef;
  sourcePool: PluginRef;
}>;
