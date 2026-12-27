import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

export type AttackMode = "armed" | "unarmed";

/** `actorDamage` 是 `strength-damage` 算出的量，不是属性字段。 */
type AttackPowerContext = Readonly<{
  mode: AttackMode;
  actorDamage: number;
  equipmentFinals: Stats;
}>;

const paramsSchema = z.strictObject({});

export const attackPower = definePlugin({
  key: "attack-power",
  version: 1,
  params: paramsSchema,
  evaluate: ({ mode, actorDamage, equipmentFinals }: AttackPowerContext) =>
    actorDamage + (mode === "armed" ? equipmentFinals.damage : 0),
});
