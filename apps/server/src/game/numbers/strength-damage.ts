import { z } from "zod";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type StrengthDamageContext = Readonly<{ strength: number }>;

const paramsSchema = z.strictObject({ enabled: z.boolean() });

const strengthDamage = definePlugin({
  key: "strength-damage",
  version: 1,
  params: paramsSchema,
  evaluate: ({ strength }: StrengthDamageContext, { enabled }) => (enabled ? strength : 0),
});

const registry = createPluginRegistry<StrengthDamageContext, number>([strengthDamage]);

export function strengthToDamage(strength: number, rule: PluginRef): number {
  return registry.evaluate(rule, { strength });
}

export function validateStrengthDamageRule(rule: PluginRef): void {
  registry.validate(rule);
}
