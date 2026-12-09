import { addStats, finalsOf, type Stats, sourcesOf } from "../kernel/attributes";
import { type StatusEffect, statusEffectSources } from "../kernel/status-effects";
import type { EquipmentSlots } from "../kernel/types";

/**
 * 角色现值与装备终值的收集；纯函数，不读库。
 *
 * 源属性归角色，终值只来自道具；换算归 `combat.ts`。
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

export function effectiveSourcesOf(wearer: Wearer): Stats {
  return addStats(
    sourcesOf(wearer.stats),
    ...wornItemsOf(wearer).map((item) => sourcesOf(item.stats)),
    statusEffectSources(wearer.statusEffects),
  );
}

/** `instrument` 不在穿戴槽时补入一次；在穿道具不分类别。 */
export function equipmentFinalsOf(wearer: Wearer, instrument?: Wearable): Stats {
  const worn = wornItemsOf(wearer);
  const extras =
    instrument === undefined || isWorn(wearer, instrument) ? [] : [finalsOf(instrument.stats)];
  return addStats(...worn.map((item) => finalsOf(item.stats)), ...extras);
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
