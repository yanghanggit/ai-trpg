import { z } from "zod";
import { definePlugin } from "../../plugins/registry";
import { addStats, finalsOf, type Stats, sourcesOf } from "../../stats";

export type SourcePool = Readonly<{
  sources: Stats;
  finals: Stats;
}>;

export type SourcePoolContext = Readonly<{
  actor: Stats;
  worn: readonly Stats[];
  statusEffects: Stats;
  instrument?: Stats;
}>;

const paramsSchema = z.strictObject({
  actorSources: z.boolean(),
  wornSources: z.boolean(),
  statusEffectSources: z.boolean(),
  actorFinals: z.boolean().default(true),
  wornFinals: z.boolean(),
  instrumentFinals: z.boolean(),
});

export const sourcePool = definePlugin({
  key: "source-pool",
  version: 1,
  params: paramsSchema,
  evaluate: (context: SourcePoolContext, params): SourcePool => ({
    sources: addStats(
      params.actorSources ? sourcesOf(context.actor) : undefined,
      ...(params.wornSources ? context.worn.map((stats) => sourcesOf(stats)) : []),
      params.statusEffectSources ? sourcesOf(context.statusEffects) : undefined,
    ),
    finals: addStats(
      params.actorFinals ? finalsOf(context.actor) : undefined,
      ...(params.wornFinals ? context.worn.map((stats) => finalsOf(stats)) : []),
      params.instrumentFinals && context.instrument !== undefined
        ? finalsOf(context.instrument)
        : undefined,
    ),
  }),
});
