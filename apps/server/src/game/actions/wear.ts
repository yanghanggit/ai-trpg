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

/**
 * 换装的解析与落账：单件动作（`equip` / `unequip`）与批量提交（`plan.wear`）共用一份。
 *
 * 两条路径的差别只在「一次提交里有几条」：单件动作仍受 `MAX_ACTIONS_PER_TURN` 约束，
 * 批量提交是玩家席位的一次整理，条数不限。校验、槽位写入与公共事件因此只写一遍。
 */

/** 一条已解析的换装：装上哪件（含被替换下来的那件）或卸下哪件。 */
export type ResolvedWearChange =
  | {
      kind: "equip";
      slot: EquipmentSlot;
      item: ItemRow;
      /** 同槽原本那件；空槽时为 undefined。外观要不要重算也要看它。 */
      replaced?: ItemRow;
    }
  | {
      kind: "unequip";
      slot: EquipmentSlot;
      itemName: string;
      /** 读不到道具行时为 undefined：数据不一致时按「可能影响外观」保守处理。 */
      item?: ItemRow;
    };

/** 一次换装的解析结果：逐条变更、落账后的槽位索引、外观要不要重算。 */
export type ResolvedWear = {
  changes: ResolvedWearChange[];
  equipment: EquipmentSlots;
  affectsAppearance: boolean;
};

/**
 * 校验并解析一串换装，不写库。
 *
 * 变更按提交顺序叠加在一份模拟的槽位索引上，所以 `equip` 的「被替换下来那件」与
 * `unequip` 的「卸的是哪件」都读得到。任何一条不成立就整批抛出——与 `loot` 的
 * 整批校验同口径，不做部分成功。
 */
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
      // 大类与槽不匹配在这里就拒；写入期 `equipSlot` 会再校验一次。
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
    // 读不到道具时按「可能影响外观」处理：宁可多算一次，也不留下旧外观。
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

/** 公共事件流与自己的反馈各自怎么说这件事。 */
function wearSentence(actorName: string, change: ResolvedWearChange): string {
  return `${actorName}${wearClause(change)}。`;
}

/** 一句话的动词部分：公共事件带人名，自己的反馈带「你」，共用同一个说法。 */
function wearClause(change: ResolvedWearChange): string {
  const label = EQUIPMENT_SLOT_LABELS[change.slot];
  return change.kind === "equip"
    ? `穿上了${change.item.name}（${label}）`
    : `卸下了${change.itemName}（${label}）`;
}

/**
 * 落账一批换装：槽位索引只写一次，公共事件逐条写（谁把什么穿到哪个槽是世界事实）。
 *
 * 返回给发起人的反馈：单条时就是那一句（与单件动作原来的文案一致），
 * 多条时收成一行汇总——一次提交一条记忆，不拆成 N 条。
 */
export async function applyWearChanges(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedWear,
  now: Date,
): Promise<{ feedback: string; affectsAppearance: boolean }> {
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  await setActorEquipment(executor, actor.id, resolved.equipment, now);
  // 同一事务里后续动作要读穿戴：索引同步到内存，免得读到提交前的快照。
  actorRow.actor.equipment = resolved.equipment;

  for (const change of resolved.changes) {
    await appendPublicMessage(executor, gameId, actor.id, {
      kind: change.kind,
      stageId: actorRow.stage.id,
      visibility: "stage",
      content: wearSentence(actor.name, change),
    });
  }

  // 单条时就是原来那一句（单件动作的文案不变）；多条收成一行汇总——
  // 一次提交一条记忆，不拆成 N 条。
  const feedback =
    resolved.changes.length === 1 && resolved.changes[0] !== undefined
      ? `你${wearClause(resolved.changes[0])}。`
      : `你整理了装备：${resolved.changes.map(wearClause).join("、")}。`;

  return { feedback, affectsAppearance: resolved.affectsAppearance };
}
