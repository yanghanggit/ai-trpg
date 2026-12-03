import { GameError } from "../errors";
import {
  equippedSlotOf,
  equipSlot,
  participatesInAppearance,
  slotForItemKind,
  unequipSlot,
} from "../item-state";
import { EQUIPMENT_SLOT_LABELS, type EquipmentSlot, type EquipmentSlots } from "../kernel/types";
import { resolveActorItem } from "../lookup";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { loadActorItemByName } from "../persistence/items";
import type { ActorWithStageRow, Executor, ItemRow } from "../persistence/rows";

/**
 * 一次换装的解析与落账：`equip` 与 `unequip` 共用这一份。
 *
 * 换装只改槽位索引，道具行不动——「换下」不等于「回到背包」，它本来就没离开过背包。
 */

export type ResolvedWearChange =
  | {
      kind: "equip";
      slot: EquipmentSlot;
      item: ItemRow;
      /** 同槽原本那件；外观重算也要看它。 */
      replaced?: ItemRow;
    }
  | {
      kind: "unequip";
      slot: EquipmentSlot;
      itemName: string;
      /** 读不到道具行时为空，按可能影响外观处理。 */
      item?: ItemRow;
    };

export type ResolvedWear = {
  change: ResolvedWearChange;
  equipment: EquipmentSlots;
  affectsAppearance: boolean;
};

/** 槽位由大类推出；不可穿戴的大类没有槽。 */
function slotOfItem(item: ItemRow): EquipmentSlot {
  const slot = slotForItemKind(item.kind);
  if (slot === undefined) {
    throw new GameError("invalid_action", `这件道具不能穿戴: ${item.name}`);
  }
  return slot;
}

/**
 * 解析穿上：先取道具，再定槽。
 *
 * 槽位省略时按大类推出；显式给槽只用于把「大类对不上槽」说清楚——最终校验仍在 `equipSlot`。
 * 已经穿着这一件时直接拒绝：重穿一次不改变任何状态，不该写事件、不该烧一回合。
 */
export async function resolveEquipChange(
  executor: Executor,
  actorRow: ActorWithStageRow,
  itemName: string,
  requestedSlot?: EquipmentSlot,
): Promise<ResolvedWear> {
  const actorId = actorRow.actor.id;
  const equipment = actorRow.actor.equipment;
  const item = await resolveActorItem(executor, actorId, itemName);
  const slot = requestedSlot ?? slotOfItem(item);
  if (equipment[slot] === item.name) {
    throw new GameError("invalid_action", `已经穿着这件道具: ${item.name}`);
  }
  const replacedName = equipment[slot];
  // 先校验大类与槽，再算替换下来的那件。
  equipSlot(equipment, slot, item);
  const replaced =
    replacedName === undefined
      ? undefined
      : await loadActorItemByName(executor, actorId, replacedName);
  return {
    change: { kind: "equip", slot, item, ...(replaced === undefined ? {} : { replaced }) },
    equipment: equipSlot(equipment, slot, item),
    affectsAppearance:
      participatesInAppearance(item) ||
      (replaced !== undefined && participatesInAppearance(replaced)),
  };
}

/**
 * 解析脱下：给槽或给道具名，至少一个。
 *
 * 给名字时按索引找它当前占的槽；两边都给时要求一致，免得「点着 A 卸 B」这种半真半假的提交。
 */
export async function resolveUnequipChange(
  executor: Executor,
  actorRow: ActorWithStageRow,
  input: { slot?: EquipmentSlot; itemName?: string },
): Promise<ResolvedWear> {
  const actorId = actorRow.actor.id;
  const actorName = actorRow.actor.name;
  const equipment = actorRow.actor.equipment;

  if (input.slot === undefined && input.itemName === undefined) {
    throw new GameError("invalid_action", "unequip 需要道具名或槽位");
  }
  const slot =
    input.slot ??
    (input.itemName === undefined ? undefined : equippedSlotOf(equipment, input.itemName));
  if (slot === undefined) {
    throw new GameError("invalid_action", `你身上没有穿着这件道具: ${input.itemName ?? ""}`);
  }
  const wornName = equipment[slot];
  if (wornName === undefined) {
    throw new GameError("invalid_action", `${EQUIPMENT_SLOT_LABELS[slot]}槽没有装备: ${actorName}`);
  }
  if (input.itemName !== undefined && input.itemName !== wornName) {
    throw new GameError(
      "invalid_action",
      `${EQUIPMENT_SLOT_LABELS[slot]}槽穿的是${wornName}，不是${input.itemName}`,
    );
  }
  const item = await loadActorItemByName(executor, actorId, wornName);
  return {
    change: {
      kind: "unequip",
      slot,
      itemName: wornName,
      ...(item === undefined ? {} : { item }),
    },
    equipment: unequipSlot(equipment, slot),
    affectsAppearance: item === undefined || participatesInAppearance(item),
  };
}

/** 一次换装写成一句话：穿、换下、脱，三种说法各自只有一处。 */
function wearClause(change: ResolvedWearChange): string {
  const label = EQUIPMENT_SLOT_LABELS[change.slot];
  if (change.kind === "equip") {
    return change.replaced === undefined
      ? `穿上了${change.item.name}（${label}）`
      : `穿上了${change.item.name}（${label}），换下了${change.replaced.name}`;
  }
  return `卸下了${change.itemName}（${label}）`;
}

/** 落账一次换装：写索引、写一条公共事件，反馈是发起人自己的那一句。 */
export async function applyWearChange(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedWear,
  now: Date,
): Promise<{ feedback: string; affectsAppearance: boolean }> {
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  await setActorEquipment(executor, actor.id, resolved.equipment, now);
  actorRow.actor.equipment = resolved.equipment;

  const clause = wearClause(resolved.change);
  await appendPublicMessage(executor, gameId, actor.id, {
    kind: resolved.change.kind,
    stageId: actorRow.stage.id,
    visibility: "stage",
    content: `${actor.name}${clause}。`,
  });

  return { feedback: `你${clause}。`, affectsAppearance: resolved.affectsAppearance };
}
