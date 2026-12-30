import type { ItemKind } from "../kernel/item-kinds";
import type { ItemState, WearableItemState } from "../kernel/item-state";
import { type ItemValueInput, itemColumnValues } from "../persistence/item-values";

/**
 * 道具状态的投影：数据库那行 → `ItemState`，以及「它能不能穿 / 参不参与外观」。
 *
 * 这里只做形状与归一（缺省字段、旧值兜底），不判断身份与归属。穿戴在 `slots.ts`。
 */

export function toItemState(row: ItemValueInput & { id: string; seq: number }): ItemState {
  const fields = itemColumnValues(row);
  const base = {
    id: row.id,
    seq: row.seq,
    key: row.key ?? row.name,
    name: fields.name,
    look: fields.look,
    ...(fields.description === null ? {} : { description: fields.description }),
    count: fields.count,
    affixes: fields.affixes,
    actions: fields.actions,
    stats: fields.stats,
    maxTargets: fields.maxTargets,
    components: fields.components,
  };
  switch (row.kind) {
    case "weapon":
      return { ...base, kind: "weapon" };
    case "armor":
      return { ...base, kind: "armor" };
    case "accessory":
      return {
        ...base,
        kind: "accessory",
        participatesInAppearance: fields.participatesInAppearance,
      };
    case "consumable":
      return { ...base, kind: "consumable" };
    case "special":
      return { ...base, kind: "special" };
    case "material":
      return { ...base, kind: "material" };
    case "currency":
      return { ...base, kind: "currency" };
    case "scenery":
      return { ...base, kind: "scenery" };
    default: {
      const exhaustive: never = row.kind;
      throw new Error(`未知道具类型: ${String(exhaustive)}`);
    }
  }
}

export function isWearable(item: ItemState): item is WearableItemState {
  return item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory";
}

/**
 * 这件穿戴是否让旁人被动感知：作为外观推理的输入、进同舞台名单、换装时给不给信号。
 *
 * 武器与护甲总是参与；饰品由内容在道具定义上声明——同一个槽位在不同题材里
 * 可能是项链，也可能是看不见的植入物。换装后要不要重算外观也用它判定。
 * 见 `docs/appearance.md`。
 */
export function participatesInAppearance(item: {
  kind: ItemKind;
  participatesInAppearance?: boolean | null;
}): boolean {
  return item.kind !== "accessory" || item.participatesInAppearance === true;
}
