import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

type BlockContext = Readonly<{
  sources: Stats;
  equipmentFinals: Stats;
}>;

const paramsSchema = z.strictObject({});

export const equipmentBlock = definePlugin({
  key: "equipment-block",
  version: 1,
  params: paramsSchema,
  evaluate: ({ equipmentFinals }: BlockContext) => equipmentFinals.block,
});
