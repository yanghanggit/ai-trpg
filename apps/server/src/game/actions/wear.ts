import { GameError } from "../errors";
import { equipSlot, participatesInAppearance, unequipSlot } from "../item-state";
import {
  EQUIPMENT_SLOT_LABELS,
  type EquipmentSlot,
  type EquipmentSlots,
  type WearChange,
} from "../kernel/types";
import { resolveActorItem } from "../lookup";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { loadActorItemByName } from "../persistence/items";
import type { ActorWithStageRow, Executor, ItemRow } from "../persistence/rows";

/** 单件动作与批量提交共用的换装解析与落账。 */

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
  changes: ResolvedWearChange[];
  equipment: EquipmentSlots;
  affectsAppearance: boolean;
};

/** 校验并解析一串换装，不写库；任何一条不成立就整批抛出（不做部分成功）。 */
export async function resolveWearChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  changes: readonly WearChange[],
): Promise<ResolvedWear> {
  const actorId = actorRow.actor.id;
  const actorName = actorRow.actor.name;
  let equipment = actorRow.actor.equipment;
  let affectsAppearance = false;
  const resolved: ResolvedWearChange[] = [];

  for (const change of changes) {
    const label = EQUIPMENT_SLOT_LABELS[change.slot];
    if (change.kind === "equip") {
      const item = await resolveActorItem(executor, actorId, change.itemName);
      const replacedName = equipment[change.slot];
      // 先校验大类与槽，再算替换下来的那件。
      equipSlot(equipment, change.slot, item);
      const replaced =
        replacedName === undefined
          ? undefined
          : await loadActorItemByName(executor, actorId, replacedName);
      equipment = equipSlot(equipment, change.slot, item);
      affectsAppearance =
        affectsAppearance ||
        participatesInAppearance(item) ||
        (replaced !== undefined && participatesInAppearance(replaced));
      resolved.push({
        kind: "equip",
        slot: change.slot,
        item,
        ...(replaced === undefined ? {} : { replaced }),
      });
      continue;
    }

    const itemName = equipment[change.slot];
    if (itemName === undefined) {
      throw new GameError("invalid_action", `${label}槽没有装备: ${actorName}`);
    }
    const item = await loadActorItemByName(executor, actorId, itemName);
    equipment = unequipSlot(equipment, change.slot);
    affectsAppearance = affectsAppearance || item === undefined || participatesInAppearance(item);
    resolved.push({
      kind: "unequip",
      slot: change.slot,
      itemName,
      ...(item === undefined ? {} : { item }),
    });
  }

  return { changes: resolved, equipment, affectsAppearance };
}

function wearSentence(actorName: string, change: ResolvedWearChange): string {
  return `${actorName}${wearClause(change)}。`;
}

function wearClause(change: ResolvedWearChange): string {
  const label = EQUIPMENT_SLOT_LABELS[change.slot];
  return change.kind === "equip"
    ? `穿上了${change.item.name}（${label}）`
    : `卸下了${change.itemName}（${label}）`;
}

/** 落账一批换装：索引只写一次，公共事件逐条，反馈合并成一次行动的一句话。 */
export async function applyWearChanges(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedWear,
  now: Date,
): Promise<{ feedback: string; affectsAppearance: boolean }> {
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  await setActorEquipment(executor, actor.id, resolved.equipment, now);
  actorRow.actor.equipment = resolved.equipment;

  for (const change of resolved.changes) {
    await appendPublicMessage(executor, gameId, actor.id, {
      kind: change.kind,
      stageId: actorRow.stage.id,
      visibility: "stage",
      content: wearSentence(actor.name, change),
    });
  }

  const feedback =
    resolved.changes.length === 1 && resolved.changes[0] !== undefined
      ? `你${wearClause(resolved.changes[0])}。`
      : `你整理了装备：${resolved.changes.map(wearClause).join("、")}。`;

  return { feedback, affectsAppearance: resolved.affectsAppearance };
}
