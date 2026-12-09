import { z } from "zod";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

export type AttackMode = "armed" | "unarmed";

type AttackPowerContext = Readonly<{
  mode: AttackMode;
  strengthDamage: number;
  equipmentDamage: number;
}>;

const paramsSchema = z.strictObject({});

const attackPower = definePlugin({
  key: "attack-power",
  version: 1,
  params: paramsSchema,
  evaluate: ({ mode, strengthDamage, equipmentDamage }: AttackPowerContext) =>
    strengthDamage + (mode === "armed" ? equipmentDamage : 0),
});

const registry = createPluginRegistry<AttackPowerContext, number>([attackPower]);

export function attackPowerOf(
  mode: AttackMode,
  strengthDamage: number,
  equipmentDamage: number,
  rule: PluginRef,
): number {
  return registry.evaluate(rule, { mode, strengthDamage, equipmentDamage });
}

export function validateAttackPowerRule(rule: PluginRef): void {
  registry.validate(rule);
}
