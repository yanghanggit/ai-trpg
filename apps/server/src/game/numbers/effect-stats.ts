import { z } from "zod";
import { SOURCE_STAT_KEYS, type StatKey } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

const paramsSchema = z.strictObject({
  keys: z.array(z.enum(SOURCE_STAT_KEYS)).min(1),
});

const effectStats = definePlugin({
  key: "effect-stats",
  version: 1,
  params: paramsSchema,
  evaluate: (_context: Record<string, never>, { keys }): readonly StatKey[] => keys,
});

const registry = createPluginRegistry<Record<string, never>, readonly StatKey[]>([effectStats]);

export function effectStatKeysOf(rule: PluginRef): readonly StatKey[] {
  return registry.evaluate(rule, {});
}

export function validateEffectStatsRule(rule: PluginRef): void {
  registry.validate(rule);
}
