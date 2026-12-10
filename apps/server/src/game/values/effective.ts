import type { StatKey, Stats } from "../kernel/attributes";
import { EFFECT_STAT_KEYS, type StatusEffect, statusEffectSources } from "../kernel/status-effects";
import type { EquipmentSlots } from "../kernel/types";
import type { PluginRef } from "../rule-plugins";
import { GAMEPLAY_RULES } from "../rules";
import { resolveSourcePool, type SourcePool } from "../rules/source-pool";

/**
 * 把角色、穿戴与状态效果整理成 `source-pool` 的输入；纯函数，不读库。
 */

/** 穿戴或本次动用的道具；数据库行与运行时状态都满足。 */
export type Wearable = { readonly name: string; readonly stats: Stats };

/** 现值计算输入。 */
export type Wearer = {
  readonly stats: Stats;
  readonly equipment: EquipmentSlots;
  readonly items: readonly Wearable[];
  readonly statusEffects: readonly StatusEffect[];
};

export function sourcePoolOf(
  wearer: Wearer,
  effectStats: readonly StatKey[] = EFFECT_STAT_KEYS,
  instrument?: Wearable,
  rule: PluginRef = GAMEPLAY_RULES.sourcePool,
): SourcePool {
  const extra = instrument === undefined || isWorn(wearer, instrument) ? undefined : instrument;
  return resolveSourcePool(
    {
      actor: wearer.stats,
      worn: wornItemsOf(wearer).map((item) => item.stats),
      effects: statusEffectSources(wearer.statusEffects, effectStats),
      ...(extra === undefined ? {} : { instrument: extra.stats }),
    },
    rule,
  );
}

export function effectiveSourcesOf(
  wearer: Wearer,
  effectStats: readonly StatKey[] = EFFECT_STAT_KEYS,
  rule: PluginRef = GAMEPLAY_RULES.sourcePool,
): Stats {
  return sourcePoolOf(wearer, effectStats, undefined, rule).sources;
}

/** `instrument` 不在穿戴槽时补入一次；在穿道具不分类别。 */
export function equipmentFinalsOf(
  wearer: Wearer,
  instrument?: Wearable,
  rule: PluginRef = GAMEPLAY_RULES.sourcePool,
): Stats {
  return sourcePoolOf(wearer, EFFECT_STAT_KEYS, instrument, rule).finals;
}

function wornItemsOf(wearer: Wearer): readonly Wearable[] {
  const wornNames = wornNamesOf(wearer.equipment);
  return wearer.items.filter((item) => wornNames.has(item.name));
}

function isWorn(wearer: Wearer, item: Wearable): boolean {
  return wornNamesOf(wearer.equipment).has(item.name);
}

/** 槽位中的道具名；悬空槽位留给调用方的过滤跳过。 */
function wornNamesOf(equipment: EquipmentSlots): ReadonlySet<string> {
  return new Set(Object.values(equipment).filter((name): name is string => name !== undefined));
}
