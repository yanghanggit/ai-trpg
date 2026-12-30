import { type Stats, toStats } from "@ai-trpg/engine/stats";
import type { CarriedActionKind } from "../kernel/actor-action";
import { type AffixesByTriggerKind, normalizeAffixesByTriggerKind } from "../kernel/affixes";
import type { ItemKind } from "../kernel/item-kinds";
import type { Item } from "../kernel/item-state";

/** 内容定义、道具行与快照共有的道具字段。 */
export type ItemValueInput = {
  key?: string | null;
  name: string;
  look: string;
  description?: string | null;
  kind: ItemKind;
  components?: readonly Item[] | null;
  count?: number;
  stats?: Partial<Stats>;
  maxTargets?: number;
  affixes?: AffixesByTriggerKind;
  actions?: readonly CarriedActionKind[];
  participatesInAppearance?: boolean | null;
};

/** 组成树逐层补齐空数组，保证每个节点都带 `components`。 */
function normalizeComponents(components: readonly Item[] | null | undefined): Item[] {
  return (components ?? []).map((item) => ({
    ...item,
    components: normalizeComponents(item.components),
  }));
}

/**
 * 道具行的公共列（不含 id、seq、归属列与时间戳）；缺省值在这里归一。
 * 变体字段按大类收口：`participatesInAppearance` 只留在 accessory。
 */
export function itemColumnValues(item: ItemValueInput) {
  return {
    key: item.key ?? null,
    name: item.name,
    look: item.look,
    description: item.description ?? null,
    kind: item.kind,
    components: normalizeComponents(item.components),
    count: item.count ?? 1,
    stats: toStats(item.stats),
    maxTargets: item.maxTargets ?? 1,
    affixes: normalizeAffixesByTriggerKind(item.affixes),
    actions: [...(item.actions ?? [])],
    participatesInAppearance:
      item.kind === "accessory" ? (item.participatesInAppearance ?? false) : false,
  };
}
