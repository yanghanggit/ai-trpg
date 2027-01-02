import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import { SOURCE_STAT_KEYS, type StatKey } from "../../stats";

const paramsSchema = z.strictObject({
  keys: z.array(z.enum(SOURCE_STAT_KEYS)).min(1),
});

export const statusEffectStats = definePlugin({
  key: "status-effect-stats",
  version: 1,
  params: paramsSchema,
  evaluate: (_context: Record<string, never>, { keys }): readonly StatKey[] => keys,
});
