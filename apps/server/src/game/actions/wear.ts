import { GameError } from "../errors";
import {
  equippedSlotOf,
  equipSlot,
  participatesInAppearance,
  slotForItemKind,
  unequipSlot,
} from "../item-state";
import type { WearMessagePayload } from "../kernel/message-payload";
import {
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type EquipmentSlots,
} from "../kernel/types";
import { resolveActorItem } from "../lookup";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { loadActorItemByName } from "../persistence/items";
import type { ActorWithStageRow, Executor, ItemRow } from "../persistence/rows";
import type { ActionResult } from "./registry";
import { ACTION_TOOL_NAMES } from "./tool-names";

/**
 * 换装：`equip` 与 `unequip` 共用的那套实现——改的是同一份索引、判的是同一件事
 * （要不要重算外观）、写的是同一句穿脱。分开各写一份就会漂移，所以解析与落账都收在这里。
 *
 * 换装只改槽位索引，道具行不动——「换下」不等于「回到背包」，它本来就没离开过背包。
 *
 * 一批要么全成立、要么一件都不落账，所以整批解析完才写索引。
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

/** 一次换装的解析结果：逐件的改动 + 落账后的整份索引 + 要不要重算外观。 */
export type WearOutcome = {
  /** 逐件的换装，顺序即提交顺序。 */
  changes: ResolvedWearChange[];
  /** 整批算完之后的槽位索引。 */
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
 * 命令式穿上：一件一件按顺序落到索引上。
 *
 * 同一批里两件进同一个槽就整批拒绝——让「后到的赢」等于把结果交给数组顺序。
 */
export async function resolveEquipChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  itemNames: readonly string[],
): Promise<WearOutcome> {
  const actorId = actorRow.actor.id;
  let equipment: EquipmentSlots = { ...actorRow.actor.equipment };
  const changes: ResolvedWearChange[] = [];
  const filled = new Set<EquipmentSlot>();
  let affectsAppearance = false;

  for (const itemName of itemNames) {
    const item = await resolveActorItem(executor, actorId, itemName);
    const slot = slotOfItem(item);
    if (filled.has(slot)) {
      throw new GameError(
        "invalid_action",
        `${EQUIPMENT_SLOT_LABELS[slot]}槽一次只能穿一件: ${item.name}`,
      );
    }
    const replacedName = equipment[slot];
    if (replacedName === item.name) {
      throw new GameError("invalid_action", `已经穿着这件道具: ${item.name}`);
    }
    // 先校验大类与槽，再算替换下来的那件。
    const next = equipSlot(equipment, slot, item);
    const replaced =
      replacedName === undefined
        ? undefined
        : await loadActorItemByName(executor, actorId, replacedName);
    changes.push({
      kind: "equip",
      slot,
      item,
      ...(replaced === undefined ? {} : { replaced }),
    });
    equipment = next;
    filled.add(slot);
    if (
      participatesInAppearance(item) ||
      (replaced !== undefined && participatesInAppearance(replaced))
    ) {
      affectsAppearance = true;
    }
  }

  return { changes, equipment, affectsAppearance };
}

/** 命令式脱下：道具名与槽位两种写法都翻成槽，所以同一个槽被说两遍只是同一件事。 */
export async function resolveUnequipChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  input: { itemNames?: readonly string[]; slots?: readonly EquipmentSlot[] },
): Promise<WearOutcome> {
  const actorId = actorRow.actor.id;
  const actorName = actorRow.actor.name;
  const equipment = actorRow.actor.equipment;

  if ((input.itemNames?.length ?? 0) === 0 && (input.slots?.length ?? 0) === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.unequip} 需要道具名或槽位`);
  }

  // 先把两种寻址都翻成槽：这一批到底动哪几格，只有这一个答案。
  const targets = new Set<EquipmentSlot>();
  for (const itemName of input.itemNames ?? []) {
    const slot = equippedSlotOf(equipment, itemName);
    if (slot === undefined) {
      throw new GameError("invalid_action", `你身上没有穿着这件道具: ${itemName}`);
    }
    targets.add(slot);
  }
  for (const slot of input.slots ?? []) {
    if (equipment[slot] === undefined) {
      throw new GameError(
        "invalid_action",
        `${EQUIPMENT_SLOT_LABELS[slot]}槽没有装备: ${actorName}`,
      );
    }
    targets.add(slot);
  }

  const changes: ResolvedWearChange[] = [];
  let next: EquipmentSlots = { ...equipment };
  let affectsAppearance = false;
  // 按槽位的固定顺序排：一批里的先后由槽决定，不随调用方写的顺序变。
  for (const slot of EQUIPMENT_SLOTS.filter((candidate) => targets.has(candidate))) {
    const itemName = equipment[slot];
    if (itemName === undefined) {
      continue;
    }
    const item = await loadActorItemByName(executor, actorId, itemName);
    changes.push({
      kind: "unequip",
      slot,
      itemName,
      ...(item === undefined ? {} : { item }),
    });
    next = unequipSlot(next, slot);
    if (item === undefined || participatesInAppearance(item)) {
      affectsAppearance = true;
    }
  }

  return { changes, equipment: next, affectsAppearance };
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

/**
 * 同一次换装的结构化参数：与 `wearClause` 同一份输入，一个给句子、一个给字段。
 *
 * 槽位、道具 id 与「换下了哪件」在中文句子里读不出来，客户端要做槽位动画就得靠这里。
 */
function wearPayload(change: ResolvedWearChange): WearMessagePayload {
  const itemName = change.kind === "equip" ? change.item.name : change.itemName;
  const itemId = change.item?.id;
  const replaced = change.kind === "equip" ? change.replaced : undefined;
  return {
    slot: change.slot,
    itemName,
    ...(itemId === undefined ? {} : { itemId }),
    ...(replaced === undefined
      ? {}
      : { replacedItemName: replaced.name, replacedItemId: replaced.id }),
  };
}

/** 落账一次换装：索引写一次，公共事件一件一条，反馈逐句拼起来。 */
export async function applyWearChanges(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  outcome: WearOutcome,
  now: Date,
): Promise<ActionResult> {
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  await setActorEquipment(executor, actor.id, outcome.equipment, now);
  actorRow.actor.equipment = outcome.equipment;

  const lines: string[] = [];
  for (const change of outcome.changes) {
    const clause = wearClause(change);
    await appendPublicMessage(executor, gameId, actor.id, {
      kind: change.kind,
      // `actorRow.stage` 是回合开始时的舞台；换装与移动都是非对话动作、一回合只能一件，
      // 所以两者不会同回合。若放开动作上限，这里要改成这个动作自己的舞台。
      stageId: actorRow.stage.id,
      content: `${actor.name}${clause}。`,
      payload: wearPayload(change),
    });
    lines.push(`你${clause}。`);
  }

  return { feedback: lines.join("\n"), affectsAppearance: outcome.affectsAppearance };
}
