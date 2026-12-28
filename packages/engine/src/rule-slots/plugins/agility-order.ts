import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import type { Stats } from "../../stats";

export type AgilityOrderCandidate = Readonly<{
  id: string;
  seq: number;
  hp: number;
  stats: Stats;
}>;

export type OrderedActor = Readonly<{ actorId: string; stats: Stats }>;

export type AgilityOrderContext = Readonly<{
  candidates: readonly AgilityOrderCandidate[];
}>;

const paramsSchema = z.strictObject({ enabled: z.boolean() });

export const agilityOrder = definePlugin({
  key: "agility-order",
  version: 1,
  params: paramsSchema,
  evaluate: ({ candidates }: AgilityOrderContext, { enabled }): readonly OrderedActor[] =>
    candidates
      .filter((candidate) => candidate.hp > 0)
      .sort(
        (left, right) =>
          (enabled ? right.stats.agility - left.stats.agility : 0) || left.seq - right.seq,
      )
      .map(({ id, stats }) => ({ actorId: id, stats })),
});
