import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type HpCapContext = Readonly<{
  actorMaxHp: number;
  effectiveMaxHp: number;
}>;

const paramsSchema = z.strictObject({
  source: z.enum(["actor", "effective"]),
});

const hpCap = definePlugin({
  key: "hp-cap",
  version: 1,
  params: paramsSchema,
  evaluate: ({ actorMaxHp, effectiveMaxHp }: HpCapContext, { source }) =>
    source === "actor" ? actorMaxHp : effectiveMaxHp,
});

const registry = createPluginRegistry<HpCapContext, number>([hpCap]);

export function maxHpOf(actorMaxHp: number, sources: Stats, rule: PluginRef): number {
  return registry.evaluate(rule, { actorMaxHp, effectiveMaxHp: sources.maxHp });
}

export function validateHpCapRule(rule: PluginRef): void {
  registry.validate(rule);
}
