import { z } from "zod";
import { definePlugin } from "../plugins/registry";
import { itemDamageOf } from "../rule-slots";
import type { AffixPluginContext, AffixPluginResult } from "./types";

const flatParamsSchema = z.strictObject({
  damageAmount: z.number().int().nonnegative(),
});

const scaleParamsSchema = z.strictObject({
  factor: z.number().optional(),
});

type FlatParams = z.infer<typeof flatParamsSchema>;
type ScaleParams = z.infer<typeof scaleParamsSchema>;

function activeDamage(context: AffixPluginContext, damageAmount: number): AffixPluginResult {
  if (context.affected === undefined) {
    return { status: "inactive" };
  }
  return { status: "active", damageAmount };
}

function scaled(base: number, params: ScaleParams): number {
  return Math.round(base * (params.factor ?? 1));
}

export const affixFlatDamage = definePlugin({
  key: "affix-flat-damage",
  version: 1,
  params: flatParamsSchema,
  evaluate: (context: AffixPluginContext, params: FlatParams) =>
    activeDamage(context, params.damageAmount),
});

export const affixActorDamage = definePlugin({
  key: "affix-actor-damage",
  version: 1,
  params: scaleParamsSchema,
  evaluate: (context: AffixPluginContext, params: ScaleParams) =>
    activeDamage(context, scaled(context.initiator.stats.damage, params)),
});

export const affixItemDamage = definePlugin({
  key: "affix-item-damage",
  version: 1,
  params: scaleParamsSchema,
  evaluate: (context: AffixPluginContext, params: ScaleParams) =>
    activeDamage(
      context,
      scaled(itemDamageOf(context.item.stats, context.rules.itemDamage), params),
    ),
});

export const affixLocalDamage = definePlugin({
  key: "affix-local-damage",
  version: 1,
  params: scaleParamsSchema,
  evaluate: (context: AffixPluginContext, params: ScaleParams) =>
    activeDamage(context, scaled(context.affix.stats.damage, params)),
});

export const affixAmbushItemDamage = definePlugin({
  key: "affix-ambush-item-damage",
  version: 1,
  params: scaleParamsSchema,
  evaluate: (context: AffixPluginContext, params: ScaleParams) => {
    if (!context.ambush) {
      return { status: "inactive" } as const;
    }
    return activeDamage(
      context,
      scaled(itemDamageOf(context.item.stats, context.rules.itemDamage), params),
    );
  },
});
