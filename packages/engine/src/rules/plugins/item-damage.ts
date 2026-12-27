import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

type ItemDamageContext = Readonly<{ item: Stats }>;

const paramsSchema = z.strictObject({});

export const itemDamage = definePlugin({
  key: "item-damage",
  version: 1,
  params: paramsSchema,
  evaluate: ({ item }: ItemDamageContext) => item.damage,
});
