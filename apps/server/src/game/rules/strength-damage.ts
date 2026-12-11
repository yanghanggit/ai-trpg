import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type StrengthDamageContext = Readonly<{ sources: Stats }>;

const paramsSchema = z.strictObject({ enabled: z.boolean() });

const strengthDamage = definePlugin({
  key: "strength-damage",
  version: 1,
  params: paramsSchema,
  evaluate: ({ sources }: StrengthDamageContext, { enabled }) => (enabled ? sources.strength : 0),
});

const registry = createPluginRegistry<StrengthDamageContext, number>([strengthDamage]);

export function strengthToDamage(sources: Stats, rule: PluginRef): number {
  return registry.evaluate(rule, { sources });
}

export function validateStrengthDamageRule(rule: PluginRef): void {
  registry.validate(rule);
}
