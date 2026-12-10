import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

type BlockContext = Readonly<{
  sources: Stats;
  equipmentFinals: Stats;
}>;

const paramsSchema = z.strictObject({});

const equipmentBlock = definePlugin({
  key: "equipment-block",
  version: 1,
  params: paramsSchema,
  evaluate: ({ equipmentFinals }: BlockContext) => equipmentFinals.block,
});

const registry = createPluginRegistry<BlockContext, number>([equipmentBlock]);

export function blockPowerOf(sources: Stats, equipmentFinals: Stats, rule: PluginRef): number {
  return registry.evaluate(rule, { sources, equipmentFinals });
}

export function validateEquipmentBlockRule(rule: PluginRef): void {
  registry.validate(rule);
}
