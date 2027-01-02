import type { PluginRef } from "@ai-trpg/engine/plugins/types";
import { GAMEPLAY_RULES, resolveSourcePool } from "@ai-trpg/engine/rule-slots";
import type { SourcePool } from "@ai-trpg/engine/rule-slots/plugins/source-pool";
import { STATUS_EFFECT_STAT_KEYS, type StatKey, type Stats } from "@ai-trpg/engine/stats";
import type { EquipmentSlots } from "../kernel/item-kinds";
import { type StatusEffect, statusEffectSources } from "../kernel/status-effects";

/**
 * 把角色、穿戴与状态效果整理成 `source-pool` 的输入；纯函数，不读库。
 */

/** 穿戴或本次动用的道具；数据库行与运行时状态都满足。 */
export type Wearable = { readonly seq: number; readonly stats: Stats };

/** 现值计算输入。 */
export type Wearer = {
  readonly stats: Stats;
  readonly equipment: EquipmentSlots;
  readonly items: readonly Wearable[];
  readonly statusEffects: readonly StatusEffect[];
};

export function sourcePoolOf(
  wearer: Wearer,
  statusEffectStats: readonly StatKey[] = STATUS_EFFECT_STAT_KEYS,
  instrument?: Wearable,
  rule: PluginRef = GAMEPLAY_RULES.sourcePool,
): SourcePool {
  const extra = instrument === undefined || isWorn(wearer, instrument) ? undefined : instrument;
  return resolveSourcePool(
    {
      actor: wearer.stats,
      worn: wornItemsOf(wearer).map((item) => item.stats),
      statusEffects: statusEffectSources(wearer.statusEffects, statusEffectStats),
      ...(extra === undefined ? {} : { instrument: extra.stats }),
    },
    rule,
  );
}

export function effectiveSourcesOf(
  wearer: Wearer,
  statusEffectStats: readonly StatKey[] = STATUS_EFFECT_STAT_KEYS,
  rule: PluginRef = GAMEPLAY_RULES.sourcePool,
): Stats {
  return sourcePoolOf(wearer, statusEffectStats, undefined, rule).sources;
}

/** 终值块：角色本体、在穿道具与本次动用道具相加；同一件道具不重复计入。 */
export function effectiveFinalsOf(
  wearer: Wearer,
  instrument?: Wearable,
  rule: PluginRef = GAMEPLAY_RULES.sourcePool,
): Stats {
  return sourcePoolOf(wearer, STATUS_EFFECT_STAT_KEYS, instrument, rule).finals;
}

function wornItemsOf(wearer: Wearer): readonly Wearable[] {
  const wornSeqs = wornSeqsOf(wearer.equipment);
  return wearer.items.filter((item) => wornSeqs.has(item.seq));
}

function isWorn(wearer: Wearer, item: Wearable): boolean {
  return wornSeqsOf(wearer.equipment).has(item.seq);
}

/** 槽位中的道具序号；悬空槽位留给调用方的过滤跳过。 */
function wornSeqsOf(equipment: EquipmentSlots): ReadonlySet<number> {
  return new Set(Object.values(equipment).filter((seq) => seq !== undefined));
}
