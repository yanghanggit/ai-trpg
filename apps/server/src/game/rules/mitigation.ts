import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type MitigationContext = Readonly<{ attack: number; target: Stats }>;

const paramsSchema = z.strictObject({});

const subtractBlock = definePlugin({
  key: "subtract-block",
  version: 1,
  params: paramsSchema,
  evaluate: ({ attack, target }: MitigationContext) => Math.max(0, attack - target.block),
});

const registry = createPluginRegistry<MitigationContext, number>([subtractBlock]);

export function mitigateDamage(attack: number, target: Stats, rule: PluginRef): number {
  return registry.evaluate(rule, { attack, target });
}

export function validateMitigationRule(rule: PluginRef): void {
  registry.validate(rule);
}
