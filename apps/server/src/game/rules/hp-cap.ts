import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type HpCapContext = Readonly<{
  actor: Stats;
  effective: Stats;
}>;

const paramsSchema = z.strictObject({
  source: z.enum(["actor", "effective"]),
});

const hpCap = definePlugin({
  key: "hp-cap",
  version: 1,
  params: paramsSchema,
  evaluate: ({ actor, effective }: HpCapContext, { source }) =>
    source === "actor" ? actor.maxHp : effective.maxHp,
});

const registry = createPluginRegistry<HpCapContext, number>([hpCap]);

export function maxHpOf(actor: Stats, effective: Stats, rule: PluginRef): number {
  return registry.evaluate(rule, { actor, effective });
}

export function validateHpCapRule(rule: PluginRef): void {
  registry.validate(rule);
}
