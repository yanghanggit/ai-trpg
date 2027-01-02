import { carriedActionsForKind, HELD_ACTION_KINDS, isSlotActionKind } from "../actions/catalog";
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

/** 一件道具此刻借给角色的一个动作；同一个 kind 可以有多条 grant。 */
export type ActionGrant = {
  kind: CarriedActionKind;
  carrier: "slot" | "held";
  /** `carrier === "slot"` 时填提交该动作的槽位。 */
  slot?: EquipmentSlot;
  itemId: string;
  itemSeq: number;
  itemName: string;
  maxTargets: number;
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

/** 穿戴中的道具借出槽位动作；槽位或大类表外的行不授予。 */
export function carriedActions(actor: ItemHolder): ActionGrant[] {
  const grants: ActionGrant[] = [];
  for (const { slot, item } of equippedItems(actor)) {
    // 槽位与大类不匹配的行（旧数据）不授予任何动作。
    if (!EQUIPMENT_SLOT_KINDS[slot].includes(item.kind)) {
      continue;
    }
    for (const kind of itemSlotActions(item)) {
      grants.push({
        kind,
        carrier: "slot",
        slot,
        itemId: item.id,
        itemSeq: item.seq,
        itemName: item.name,
        maxTargets: item.maxTargets,
      });
    }
  }
  return grants;
}

/** 穿戴中的道具提供的动作；槽位索引指向不存在的道具时不授予。 */
export function equippedItemActions(actor: ItemHolder): SlotActionKind[] {
  return carriedActions(actor).flatMap((grant) =>
    isSlotActionKind(grant.kind) ? [grant.kind] : [],
  );
}

/** 持有携带：身上任何声明了 `affixes.use` / `affixes.fit` 的道具都借出 `use` / `fit`，与是否穿在槽里无关。 */
export function heldActions(actor: ItemHolder): ActionGrant[] {
  return onBodyItems(actor).flatMap((item) =>
    itemHeldActions(item).map((kind) => ({
      kind,
      carrier: "held" as const,
      itemId: item.id,
      itemSeq: item.seq,
      itemName: item.name,
      maxTargets: 1,
    })),
  );
}

export function heldItemActions(actor: ItemHolder): HeldActionKind[] {
  return heldActions(actor).flatMap((grant) => (isSlotActionKind(grant.kind) ? [] : [grant.kind]));
}

/** 角色此刻全部道具授予的动作：槽位携带在前，持有携带在后。 */
export function actionGrants(actor: ItemHolder): ActionGrant[] {
  return [...carriedActions(actor), ...heldActions(actor)];
}

/** 动作授予源的展示写法：槽位 · 道具名（道具序号 N）。 */
export function describeActionGrant(grant: ActionGrant): string {
  const slot =
    grant.carrier === "slot" && grant.slot !== undefined
      ? `${EQUIPMENT_SLOT_LABELS[grant.slot]} · `
      : "";
  return `${slot}${grant.itemName}（道具序号 ${grant.itemSeq}）`;
}

/** 按动作 kind 取全部授予源；同一 kind 可以有多条。 */
export function grantsForKind(grants: readonly ActionGrant[], kind: ActionKind): ActionGrant[] {
  return grants.filter((grant) => grant.kind === kind);
}

/** 选一个具体来源：指定 itemSeq 时精确匹配；省略时只在唯一来源时成立。 */
export function selectActionGrant(
  grants: readonly ActionGrant[],
  kind: CarriedActionKind,
  itemSeq: number | undefined,
  actorName: string,
): ActionGrant {
  const candidates = grantsForKind(grants, kind);
  if (itemSeq !== undefined) {
    const grant = candidates.find((candidate) => candidate.itemSeq === itemSeq);
    if (!grant) {
      throw new GameError("invalid_action", `${actorName}没有由道具序号 ${itemSeq} 提供的 ${kind}`);
    }
    return grant;
  }
  const [only] = candidates;
  if (candidates.length === 1 && only !== undefined) {
    return only;
  }
  if (candidates.length === 0) {
    throw new GameError("invalid_action", `${actorName}没有提供 ${kind} 的道具`);
  }
  const choices = candidates
    .map((candidate) => `${candidate.itemName}（道具序号 ${candidate.itemSeq}）`)
    .join("、");
  throw new GameError(
    "invalid_action",
    `${actorName}有多件道具提供 ${kind}：${choices}；请用 itemSeq 指定用哪一件`,
  );
}

/**
 * 一件道具借出的动作以及此刻是否已经授予；与 `carriedActions` / `heldActions` 同源。
 */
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
 * 一个动作在所有来源里的目标上限最大值；没有来源或没声明时为 1。
 * 单个动作的实际上限仍按选中的 `ActionGrant.maxTargets` 复核。
 */
export function actionMaxTargets(grants: readonly ActionGrant[], kind: ActionKind): number {
  return grantsForKind(grants, kind).reduce((max, grant) => Math.max(max, grant.maxTargets), 1);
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
