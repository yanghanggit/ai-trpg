import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type ItemDamageContext = Readonly<{ item: Stats }>;

const paramsSchema = z.strictObject({});

const itemDamage = definePlugin({
  key: "item-damage",
  version: 1,
  params: paramsSchema,
  evaluate: ({ item }: ItemDamageContext) => item.damage,
});

const registry = createPluginRegistry<ItemDamageContext, number>([itemDamage]);

export function itemDamageOf(item: Stats, rule: PluginRef): number {
  return registry.evaluate(rule, { item });
}

export function validateItemDamageRule(rule: PluginRef): void {
  registry.validate(rule);
}
