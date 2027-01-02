import { carriedActionsForKind, HELD_ACTION_KINDS, isSlotActionKind } from "../actions";
import { GameError } from "../errors";
import type {
  ActionKind,
  CarriedActionKind,
  HeldActionKind,
  SlotActionKind,
} from "../kernel/actor-action";
import type { ActorState } from "../kernel/actor-state";
import { hasAffixesFor } from "../kernel/affixes";
import {
  EQUIPMENT_SLOT_KINDS,
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type EquipmentSlots,
  type ItemKind,
} from "../kernel/item-kinds";
import type { ItemBaseState, ItemState, WearableItemState } from "../kernel/item-state";

import { isWearable } from "./project";

/**
 * 穿戴：谁此刻穿着什么、槽位索引怎么改、道具此刻借给角色哪些动作。
 *
 * 槽里只存道具序号，道具自己不记 `equipped`——所以指向不存在道具的槽位一律当作没穿。
 */

export type EquippedItemState = {
  slot: EquipmentSlot;
  item: WearableItemState;
};

/** 穿戴索引只引用未离身的道具：随身与掉落两个容器都算。 */
export type ItemHolder = Pick<ActorState, "items" | "equipment"> & {
  droppedItems?: readonly ItemState[];
};

/** 角色未离身的全部道具：随身道具在前，掉落道具在后。 */
export function onBodyItems(
  actor: Pick<ActorState, "items"> & { droppedItems?: readonly ItemState[] },
): ItemState[] {
  return [...actor.items, ...(actor.droppedItems ?? [])];
}

/**
 * 从 actor 的槽位索引解析出当前穿戴中的道具。
 *
 * 槽里只存道具序号；道具自身不记录 `equipped`。解析范围是随身 ∪ 掉落；
 * 指向不存在的道具时直接跳过。
 */
export function equippedItems(actor: ItemHolder): EquippedItemState[] {
  const bySeq = new Map(onBodyItems(actor).map((item) => [item.seq, item]));
  const equipped: EquippedItemState[] = [];
  for (const slot of EQUIPMENT_SLOTS) {
    const seq = actor.equipment[slot];
    if (seq === undefined) {
      continue;
    }
    const item = bySeq.get(seq);
    if (item && isWearable(item)) {
      equipped.push({ slot, item });
    }
  }
  return equipped;
}

/** 穿戴中的道具实际授予给角色的动作，带来源：哪一件、在哪个槽。 */
export type ActionGrant = {
  kind: SlotActionKind;
  slot: EquipmentSlot;
  itemId: string;
  itemSeq: number;
};

/** 一件道具能借出的槽位动作：在大类可授予的表内，且声明在 `actions` 里。 */
export function itemSlotActions(item: Pick<ItemBaseState, "kind" | "actions">): SlotActionKind[] {
  const grantable = carriedActionsForKind(item.kind);
  return item.actions.filter(
    (kind): kind is SlotActionKind => isSlotActionKind(kind) && grantable.includes(kind),
  );
}

/** 一件道具能借出的持有动作：声明了 `affixes.use` / `affixes.fit` 就借出 `use` / `fit`，与槽位无关。 */
export function itemHeldActions(item: Pick<ItemBaseState, "affixes">): HeldActionKind[] {
  return HELD_ACTION_KINDS.filter((kind) => hasAffixesFor(item, kind));
}

/** 穿戴中的道具借出槽位动作；大类表外的动作不生效。 */
export function carriedActions(actor: ItemHolder): ActionGrant[] {
  const grants: ActionGrant[] = [];
  for (const { slot, item } of equippedItems(actor)) {
    // 槽位与大类不匹配的行（旧数据）不授予任何动作。
    if (!EQUIPMENT_SLOT_KINDS[slot].includes(item.kind)) {
      continue;
    }
    for (const kind of itemSlotActions(item)) {
      grants.push({ kind, slot, itemId: item.id, itemSeq: item.seq });
    }
  }
  return grants;
}

/** 穿戴中的道具提供的动作；槽位索引指向不存在的道具时不授予。 */
export function equippedItemActions(actor: ItemHolder): SlotActionKind[] {
  return carriedActions(actor).map((grant) => grant.kind);
}

/** 持有携带的动作：与槽位无关，来源只有那件道具。 */
export type HeldActionGrant = {
  kind: HeldActionKind;
  itemId: string;
  itemSeq: number;
};

/** 持有携带：身上任何声明了 `affixes.use` / `affixes.fit` 的道具都借出 `use` / `fit`，与是否穿在槽里无关。 */
export function heldActions(actor: ItemHolder): HeldActionGrant[] {
  return onBodyItems(actor).flatMap((item) =>
    itemHeldActions(item).map((kind) => ({ kind, itemId: item.id, itemSeq: item.seq })),
  );
}

export function heldItemActions(actor: ItemHolder): HeldActionKind[] {
  return heldActions(actor).map((grant) => grant.kind);
}

/** 单件道具能借出的动作，以及此刻是否已经授予；与 carriedActions / heldActions 同源。 */
export type ItemAffordance = {
  kind: CarriedActionKind;
  borrowedAs: "slot" | "held";
  active: boolean;
};

export function itemAffordances(
  actor: ItemHolder,
  item: Pick<ItemBaseState, "seq" | "kind" | "actions" | "affixes">,
): ItemAffordance[] {
  const slotGrants = carriedActions(actor).filter((grant) => grant.itemSeq === item.seq);
  const heldGrants = heldActions(actor).filter((grant) => grant.itemSeq === item.seq);
  return [
    ...itemSlotActions(item).map((kind) => ({
      kind,
      borrowedAs: "slot" as const,
      active: slotGrants.some((grant) => grant.kind === kind),
    })),
    ...itemHeldActions(item).map((kind) => ({
      kind,
      borrowedAs: "held" as const,
      active: heldGrants.some((grant) => grant.kind === kind),
    })),
  ];
}

/**
 * 这个槽位动作由哪件道具授予：展示形状与结算侧共用这一条判定。
 *
 * 槽位携带的口径全在 `carriedActions` / `itemSlotActions` 里，这里只按 `kind` 取一条；
 * 非槽位动作（固有、持有携带）查不到。
 */
export function grantOf(actor: ItemHolder, kind: ActionKind): ActionGrant | undefined {
  return carriedActions(actor).find((candidate) => candidate.kind === kind);
}

/**
 * 一个动作最多能指向几个目标：读授予它的那件道具的 `maxTargets`。
 *
 * 没有槽位授予者（固有动作、`use` / `fit` 这类持有携带）或道具没声明时为 1；
 * 工具形状里的数字只作描述，真正的授权由 `allowedActionKinds` 与结算端复核决定。
 * 持有携带写不进 `actions`，而 `maxTargets` 只对声明了 `actions` 的道具成立，上限恒为 1。
 * 多件道具授予同一动作时取第一件。
 */
export function actionMaxTargets(actor: ItemHolder, kind: ActionKind): number {
  const grant = grantOf(actor, kind);
  if (!grant) {
    return 1;
  }
  return onBodyItems(actor).find((item) => item.id === grant.itemId)?.maxTargets ?? 1;
}

/**
 * 大类对应的槽：反查依赖「一个大类只进一个槽」这条不变式（见 `EQUIPMENT_SLOT_KINDS`）。
 *
 * 哪天一个大类被允许进多个槽，反查就有歧义，那时 `equip` 的槽位必须显式给。
 * 不可穿戴的大类返回 undefined。
 */
export function slotForItemKind(kind: ItemKind): EquipmentSlot | undefined {
  return EQUIPMENT_SLOTS.find((slot) => EQUIPMENT_SLOT_KINDS[slot].includes(kind));
}

/**
 * 把道具放进指定的槽，同槽那件被顶下来（仍留在随身道具里，只是索引不再指向它）。
 *
 * 槽与大类必须对得上，这一条在这里守一次：正常路径的槽是由 `slotForItemKind` 推出的，
 * 所以断言不会触发；留着是因为它是「一个槽放什么」的唯一一行规则，换装与将来的调用方都读它。
 */
export function equipSlot(
  equipment: EquipmentSlots,
  slot: EquipmentSlot,
  item: { seq: number; name: string; kind: ItemKind },
): EquipmentSlots {
  if (!EQUIPMENT_SLOT_KINDS[slot].includes(item.kind)) {
    throw new GameError(
      "invalid_action",
      `道具不能放进${EQUIPMENT_SLOT_LABELS[slot]}槽: ${item.name}`,
    );
  }
  const next = withoutEquippedItem(equipment, item.seq);
  next[slot] = item.seq;
  return next;
}

/** 卸下槽位；道具本身不动，只是不再被索引。 */
export function unequipSlot(equipment: EquipmentSlots, slot: EquipmentSlot): EquipmentSlots {
  const next = { ...equipment };
  delete next[slot];
  return next;
}

/** 道具当前占据的槽位；没被穿戴时返回 undefined。 */
export function equippedSlotOf(
  equipment: EquipmentSlots,
  itemSeq: number,
): EquipmentSlot | undefined {
  return EQUIPMENT_SLOTS.find((slot) => equipment[slot] === itemSeq);
}

export function withoutEquippedItem(equipment: EquipmentSlots, itemSeq: number): EquipmentSlots {
  const next = { ...equipment };
  for (const slot of EQUIPMENT_SLOTS) {
    if (next[slot] === itemSeq) {
      delete next[slot];
    }
  }
  return next;
}
