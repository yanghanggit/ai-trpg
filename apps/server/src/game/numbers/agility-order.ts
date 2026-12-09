import { z } from "zod";
import { createPluginRegistry, definePlugin, type PluginRef } from "../rule-plugins";

export type AgilityOrderCandidate = Readonly<{
  id: string;
  seq: number;
  hp: number;
  agility: number;
}>;

type OrderedActor = Readonly<{ actorId: string; agility: number }>;

const paramsSchema = z.strictObject({ enabled: z.boolean() });

const agilityOrder = definePlugin({
  key: "agility-order",
  version: 1,
  params: paramsSchema,
  evaluate: (candidates: readonly AgilityOrderCandidate[], { enabled }): readonly OrderedActor[] =>
    candidates
      .filter((candidate) => candidate.hp > 0)
      .sort((left, right) => (enabled ? right.agility - left.agility : 0) || left.seq - right.seq)
      .map(({ id, agility }) => ({ actorId: id, agility })),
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
