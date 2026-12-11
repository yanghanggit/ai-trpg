import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

export type AttackMode = "armed" | "unarmed";

/** `actorDamage` 是 `strength-damage` 算出的量，不是属性字段。 */
type AttackPowerContext = Readonly<{
  mode: AttackMode;
  actorDamage: number;
  equipmentFinals: Stats;
}>;

const paramsSchema = z.strictObject({});

const attackPower = definePlugin({
  key: "attack-power",
  version: 1,
  params: paramsSchema,
  evaluate: ({ mode, actorDamage, equipmentFinals }: AttackPowerContext) =>
    actorDamage + (mode === "armed" ? equipmentFinals.damage : 0),
});

const registry = createPluginRegistry<AttackPowerContext, number>([attackPower]);

export function attackPowerOf(
  mode: AttackMode,
  actorDamage: number,
  equipmentFinals: Stats,
  rule: PluginRef,
): number {
  return registry.evaluate(rule, { mode, actorDamage, equipmentFinals });
}

export function validateAttackPowerRule(rule: PluginRef): void {
  registry.validate(rule);
}
