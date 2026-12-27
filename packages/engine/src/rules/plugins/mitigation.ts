import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

type MitigationContext = Readonly<{ attack: number; target: Stats }>;

const paramsSchema = z.strictObject({});

export const subtractBlock = definePlugin({
  key: "subtract-block",
  version: 1,
  params: paramsSchema,
  evaluate: ({ attack, target }: MitigationContext) => Math.max(0, attack - target.block),
});
