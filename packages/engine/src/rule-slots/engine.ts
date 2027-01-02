import { createRuleEngine } from "../plugins/registry";
import { actorDamage } from "./plugins/actor-damage";
import { agilityOrder } from "./plugins/agility-order";
import { equipmentBlock } from "./plugins/equipment-block";
import { hpCap } from "./plugins/hp-cap";
import { itemDamage } from "./plugins/item-damage";
import { subtractBlock } from "./plugins/mitigation";
import { sourcePool } from "./plugins/source-pool";
import { statusEffectStats } from "./plugins/status-effect-stats";
import { strengthDamage } from "./plugins/strength-damage";

/** 唯一插件表：键是槽位名，必须与插件 `key` 一致；同槽多版本时末尾为默认。 */
export const RULE_PLUGINS = {
  "strength-damage": [strengthDamage],
  "agility-order": [agilityOrder],
  "actor-damage": [actorDamage],
  "equipment-block": [equipmentBlock],
  "hp-cap": [hpCap],
  "subtract-block": [subtractBlock],
  "status-effect-stats": [statusEffectStats],
  "item-damage": [itemDamage],
  "source-pool": [sourcePool],
} as const;

export const ruleEngine = createRuleEngine(RULE_PLUGINS);
