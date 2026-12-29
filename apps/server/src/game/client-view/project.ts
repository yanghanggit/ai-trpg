import { STAT_KEYS, STAT_LABELS } from "@ai-trpg/engine/stats";
import type { StageState } from "../kernel/actor-state";
import type { GameStateSlice } from "../kernel/game-state";
import {
  EQUIPMENT_SLOT_KINDS,
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type EquipmentSlots,
  ITEM_KIND_LABELS,
} from "../kernel/item-kinds";
import type { ItemState } from "../kernel/item-state";
import type {
  ViewerAnchor,
  ViewerAnchorPassage,
  ViewerGame,
  ViewerItem,
  ViewerRead,
  ViewerSlot,
} from "./types";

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

export function viewerAnchors(
  stage: Pick<StageState, "anchors">,
  /** 这个锚点通向哪；不给就是普通锚点。名字的渲染规则由调用方给（观察者视角各不同）。 */
  passagesOf: (anchorKey: string) => ViewerAnchorPassage[] = () => [],
): ViewerAnchor[] {
  return stage.anchors.map((anchor) => ({
    key: anchor.key,
    name: anchor.name,
    look: anchor.look,
    ...(anchor.description === undefined ? {} : { description: anchor.description }),
    ...(anchor.situation === undefined ? {} : { situation: anchor.situation }),
    items: anchor.items.map(viewerItemOf),
    passages: passagesOf(anchor.key),
  }));
}

/** 道具的世界面：大类同时给枚举值与展示名，客户端不自己翻译。 */
export function viewerItemOf(item: ItemState): ViewerItem {
  return {
    itemSeq: item.seq,
    name: item.name,
    kind: item.kind,
    kindLabel: ITEM_KIND_LABELS[item.kind],
    look: item.look,
    ...(item.description === undefined ? {} : { description: item.description }),
    reads: itemReadsOf(item),
  };
}

/**
 * 一件道具的读数：属性里非零的那几项，加上「最多目标」与「数量」。
 *
 * 不按大类分支——大类决定哪些字段有值，这里只按值发言：武器读出伤害、护甲读出格挡、
 * 饰品多半什么都没有、成堆的东西读出数量。所以同一种写法就够，界面也就不用为大类各写一套。
 */
export function itemReadsOf(item: ItemState): ViewerRead[] {
  const reads: ViewerRead[] = STAT_KEYS.filter((key) => item.stats[key] !== 0).map((key) => ({
    label: STAT_LABELS[key],
    value: item.stats[key],
  }));
  // 只有武器会大于 1：一条动作最多扫到几个人。
  if (item.maxTargets > 1) {
    reads.push({ label: "最多目标", value: item.maxTargets });
  }
  if (item.count > 1) {
    reads.push({ label: "数量", value: item.count });
  }
  return reads;
}

/**
 * 角色背包里的一件：在公共形状上补两个槽位读数。
 *
 * 舞台与锚点上的道具不走这里——放在地上的东西没有「穿着」这回事，
 * 它们只需要 `viewerItemOf`。穿戴状态是角色自己的事实，所以读的是角色的 `equipment`。
 */
export function actorItemOf(item: ItemState, equipment: EquipmentSlots): ViewerItem {
  const wearable = EQUIPMENT_SLOTS.find((slot) => EQUIPMENT_SLOT_KINDS[slot].includes(item.kind));
  const worn = EQUIPMENT_SLOTS.find((slot) => equipment[slot] === item.seq);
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
