import {
  EQUIPMENT_SLOT_KINDS,
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type EquipmentSlots,
  type GameStateSlice,
  ITEM_KIND_LABELS,
  type ItemState,
  type StageState,
} from "../kernel/types";
import type { ViewerAnchor, ViewerGame, ViewerItem, ViewerSlot } from "./types";

/**
 * 两个视图共用的小投影：游戏头与锚点列表。
 *
 * 它们与观察者无关，放在一处比在每个视图里各抄一遍更不容易漂。
 */

export function gameOf(state: GameStateSlice): ViewerGame {
  return {
    id: state.game.id,
    name: state.game.name,
    slug: state.game.slug,
    status: state.game.status,
    version: state.game.version,
    contentVersion: state.game.contentVersion,
  };
}

export function viewerAnchors(stage: Pick<StageState, "anchors">): ViewerAnchor[] {
  return stage.anchors.map((anchor) => ({
    key: anchor.key,
    label: anchor.label,
    ...(anchor.description === undefined ? {} : { description: anchor.description }),
    items: anchor.items.map(viewerItemOf),
  }));
}

/** 道具的世界面：大类同时给枚举值与展示名，客户端不自己翻译。 */
export function viewerItemOf(item: ItemState): ViewerItem {
  return {
    name: item.name,
    kind: item.kind,
    kindLabel: ITEM_KIND_LABELS[item.kind],
    description: item.description,
  };
}

/**
 * 角色背包里的一件：在公共形状上补两个槽位读数。
 *
 * 舞台与锚点上的道具不走这里——放在地上的东西没有「穿着」这回事，
 * 它们只需要 `viewerItemOf`。穿戴状态是角色自己的事实，所以读的是角色的 `equipment`。
 */
export function actorItemOf(item: ItemState, equipment: EquipmentSlots): ViewerItem {
  const wearable = EQUIPMENT_SLOTS.find((slot) => EQUIPMENT_SLOT_KINDS[slot].includes(item.kind));
  const worn = EQUIPMENT_SLOTS.find((slot) => equipment[slot] === item.name);
  return {
    ...viewerItemOf(item),
    ...(wearable === undefined ? {} : { wearableSlot: slotOf(wearable) }),
    ...(worn === undefined ? {} : { wornSlot: slotOf(worn) }),
  };
}

/** 槽位的展示口径：枚举值给提交与对位用，展示名给界面用。 */
export function slotOf(slot: EquipmentSlot): ViewerSlot {
  return { key: slot, label: EQUIPMENT_SLOT_LABELS[slot] };
}
