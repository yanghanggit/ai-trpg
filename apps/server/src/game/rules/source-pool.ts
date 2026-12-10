import { z } from "zod";
import { addStats, finalsOf, type Stats, sourcesOf } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

export type SourcePool = Readonly<{
  sources: Stats;
  finals: Stats;
}>;

type SourcePoolContext = Readonly<{
  actor: Stats;
  worn: readonly Stats[];
  effects: Stats;
  instrument?: Stats;
}>;

const paramsSchema = z.strictObject({
  actorSources: z.boolean(),
  wornSources: z.boolean(),
  effectSources: z.boolean(),
  wornFinals: z.boolean(),
  instrumentFinals: z.boolean(),
});

const sourcePool = definePlugin({
  key: "source-pool",
  version: 1,
  params: paramsSchema,
  evaluate: (context: SourcePoolContext, params): SourcePool => ({
    sources: addStats(
      params.actorSources ? sourcesOf(context.actor) : undefined,
      ...(params.wornSources ? context.worn.map((stats) => sourcesOf(stats)) : []),
      params.effectSources ? sourcesOf(context.effects) : undefined,
    ),
    finals: addStats(
      ...(params.wornFinals ? context.worn.map((stats) => finalsOf(stats)) : []),
      params.instrumentFinals && context.instrument !== undefined
        ? finalsOf(context.instrument)
        : undefined,
    ),
  }),
});

const registry = createPluginRegistry<SourcePoolContext, SourcePool>([sourcePool]);

export function resolveSourcePool(context: SourcePoolContext, rule: PluginRef): SourcePool {
  return registry.evaluate(rule, context);
}

export function validateSourcePoolRule(rule: PluginRef): void {
  registry.validate(rule);
}
