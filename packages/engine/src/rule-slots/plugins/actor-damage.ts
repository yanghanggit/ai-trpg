import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

export type DamageMode = "armed" | "unarmed";

/** `sourceDamage` 是 `strength-damage` 算出的量，不是属性字段。 */
type ActorDamageContext = Readonly<{
  mode: DamageMode;
  sourceDamage: number;
  equipmentFinals: Stats;
}>;

const paramsSchema = z.strictObject({});

export const actorDamage = definePlugin({
  key: "actor-damage",
  version: 1,
  params: paramsSchema,
  evaluate: ({ mode, sourceDamage, equipmentFinals }: ActorDamageContext) =>
    sourceDamage + (mode === "armed" ? equipmentFinals.damage : 0),
});
