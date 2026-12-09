import { z } from "zod";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type MitigationContext = Readonly<{ attack: number; block: number }>;

const paramsSchema = z.strictObject({});

const subtractBlock = definePlugin({
  key: "subtract-block",
  version: 1,
  params: paramsSchema,
  evaluate: ({ attack, block }: MitigationContext) => Math.max(0, attack - block),
});

const registry = createPluginRegistry<MitigationContext, number>([subtractBlock]);

export function mitigateDamage(attack: number, block: number, rule: PluginRef): number {
  return registry.evaluate(rule, { attack, block });
}

export function validateMitigationRule(rule: PluginRef): void {
  registry.validate(rule);
}
