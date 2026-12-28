import { createRuleEngine, RulePluginError } from "../plugins/registry";
import type { PluginRef } from "../plugins/types";
import {
  affixActorDamage,
  affixAmbushItemDamage,
  affixFlatDamage,
  affixItemDamage,
  affixLocalDamage,
} from "./plugins";
import type { AffixPluginContext, AffixPluginResult } from "./types";

/** 词缀插件表：键是插件名，必须与插件 `key` 一致。 */
export const AFFIX_PLUGINS = {
  "affix-flat-damage": [affixFlatDamage],
  "affix-actor-damage": [affixActorDamage],
  "affix-item-damage": [affixItemDamage],
  "affix-local-damage": [affixLocalDamage],
  "affix-ambush-item-damage": [affixAmbushItemDamage],
} as const;

const affixPluginEngine = createRuleEngine(AFFIX_PLUGINS);

type AffixPluginKey = keyof typeof AFFIX_PLUGINS;

function pluginKeyOf(ref: PluginRef): AffixPluginKey {
  if (!Object.hasOwn(AFFIX_PLUGINS, ref.plugin)) {
    throw new RulePluginError(`未知词缀插件: ${ref.plugin}@${ref.version}`);
  }
  return ref.plugin as AffixPluginKey;
}

export function validateAffixPlugin(ref: PluginRef): void {
  affixPluginEngine.validate(pluginKeyOf(ref), ref);
}

export function evaluateAffixPlugin(
  ref: PluginRef,
  context: AffixPluginContext,
): AffixPluginResult {
  return affixPluginEngine.evaluate(pluginKeyOf(ref), ref, context);
}
