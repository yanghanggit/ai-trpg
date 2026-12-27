import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

type HpCapContext = Readonly<{
  actor: Stats;
  effective: Stats;
}>;

const paramsSchema = z.strictObject({
  source: z.enum(["actor", "effective"]),
});

export const hpCap = definePlugin({
  key: "hp-cap",
  version: 1,
  params: paramsSchema,
  evaluate: ({ actor, effective }: HpCapContext, { source }) =>
    source === "actor" ? actor.maxHp : effective.maxHp,
});
