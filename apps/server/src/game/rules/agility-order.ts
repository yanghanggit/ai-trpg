import { z } from "zod";
import type { Stats } from "../kernel/attributes";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

export type AgilityOrderCandidate = Readonly<{
  id: string;
  seq: number;
  hp: number;
  stats: Stats;
}>;

type OrderedActor = Readonly<{ actorId: string; stats: Stats }>;

const paramsSchema = z.strictObject({ enabled: z.boolean() });

const agilityOrder = definePlugin({
  key: "agility-order",
  version: 1,
  params: paramsSchema,
  evaluate: (candidates: readonly AgilityOrderCandidate[], { enabled }): readonly OrderedActor[] =>
    candidates
      .filter((candidate) => candidate.hp > 0)
      .sort(
        (left, right) =>
          (enabled ? right.stats.agility - left.stats.agility : 0) || left.seq - right.seq,
      )
      .map(({ id, stats }) => ({ actorId: id, stats })),
});

const registry = createPluginRegistry<readonly AgilityOrderCandidate[], readonly OrderedActor[]>([
  agilityOrder,
]);

export function orderActorsWith(
  candidates: readonly AgilityOrderCandidate[],
  rule: PluginRef,
): readonly OrderedActor[] {
  return registry.evaluate(rule, candidates);
}

export function validateAgilityOrderRule(rule: PluginRef): void {
  registry.validate(rule);
}
