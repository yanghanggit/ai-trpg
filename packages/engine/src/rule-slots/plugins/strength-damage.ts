import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

type StrengthDamageContext = Readonly<{ sources: Stats }>;

const paramsSchema = z.strictObject({ enabled: z.boolean() });

export const strengthDamage = definePlugin({
  key: "strength-damage",
  version: 1,
  params: paramsSchema,
  evaluate: ({ sources }: StrengthDamageContext, { enabled }) => (enabled ? sources.strength : 0),
});
