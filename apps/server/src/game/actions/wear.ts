import type { TraceContext } from "../../debug/trace";
import { GameError } from "../errors";
import {
  equippedSlotOf,
  equipSlot,
  participatesInAppearance,
  slotForItemKind,
  unequipSlot,
} from "../item-state";
import type { ItemSeq } from "../kernel/addressing";
import type { WearMessagePayload } from "../kernel/message-payload";
import { renderWear, wearPhrase } from "../kernel/observation-text";
import {
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type EquipmentSlots,
  type ItemKind,
} from "../kernel/types";
import { listActorItems } from "../lookup";
import { appendCustomStageObservation, appendStageMemory } from "../observations";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ActionResult } from "./registry";
import { ACTION_TOOL_NAMES } from "./tool-names";

/**
 * 换装：`equip` / `unequip` 共用的规则与落账。
 * 只改槽位索引，不移动道具行；一批要么全成立、要么一件都不落账。
 * 纯函数只吃「道具表 + 索引」，供动作结算、草稿预览与确认共用。
 */

/** 换装规则只需道具的这几项；`ItemRow` 与 `ItemState` 都满足。 */
export type WearItem = {
  id: string;
  seq: number;
  name: string;
  kind: ItemKind;
  appearsInAppearance?: boolean | null;
};

export type WearKind = "equip" | "unequip";

/** 没有声明换装的 actor 被拒时的定向说明。 */
export function wearBlockedReason(kind: WearKind, actorName: string): string {
  return kind === "equip"
    ? `${actorName}不会装备：equip 是固有动作，需要在角色内容里声明`
    : `${actorName}不会卸装：unequip 是固有动作，需要在角色内容里声明`;
}

/** 玩家草稿与结算前的同一道换装门。 */
export function assertWearAllowed(
  kind: WearKind,
  actorActions: readonly string[],
  actorName: string,
): void {
  if (!actorActions.includes(kind)) {
    throw new GameError("invalid_action", wearBlockedReason(kind, actorName));
  }
}

export type ResolvedWearChange =
  | {
      kind: "equip";
      slot: EquipmentSlot;
      item: WearItem;
      /** 同槽原本那件；外观重算也要看它。 */
      replaced?: WearItem;
      /** 是否可能改变可见外观；舞台观察与外观重算共用。 */
      affectsAppearance: boolean;
    }
  | {
      kind: "unequip";
      slot: EquipmentSlot;
      itemName: string;
      /** 读不到道具行时为空，按可能影响外观处理。 */
      item?: WearItem;
      affectsAppearance: boolean;
    };

/** 逐件改动、落账后的索引与要不要重算外观。 */
export type WearOutcome = {
  /** 顺序即提交顺序。 */
  changes: ResolvedWearChange[];
  equipment: EquipmentSlots;
  affectsAppearance: boolean;
};

/** 同名只留最早的一行，与 `resolveActorItemByName` 同口径。 */
export function itemsByNameOf(rows: readonly WearItem[]): Map<string, WearItem> {
  const byName = new Map<string, WearItem>();
  for (const row of rows) {
    if (!byName.has(row.name)) {
      byName.set(row.name, row);
    }
  }
  return byName;
}

function itemsBySeqOf(rows: readonly WearItem[]): Map<number, WearItem> {
  return new Map(rows.map((row) => [row.seq, row] as const));
}

function itemBySeq(items: ReadonlyMap<number, WearItem>, seq: ItemSeq): WearItem {
  const item = items.get(seq);
  if (item === undefined) {
    throw new GameError("invalid_action", `actor 没有这件道具: ${seq}`);
  }
  return item;
}

/** 槽位由大类推出；不可穿戴的大类没有槽。 */
function slotOfItem(item: WearItem): EquipmentSlot {
  const slot = slotForItemKind(item.kind);
  if (slot === undefined) {
    throw new GameError("invalid_action", `这件道具不能穿戴: ${item.name}`);
  }
  return slot;
}

function itemNamed(items: ReadonlyMap<string, WearItem>, name: string): WearItem {
  const item = items.get(name);
  if (item === undefined) {
    throw new GameError("invalid_action", `actor 没有这件道具: ${name}`);
  }
  return item;
}

function changeAffectsAppearance(item: WearItem | undefined, fallbackWhenMissing = false): boolean {
  if (item === undefined) {
    return fallbackWhenMissing;
  }
  return participatesInAppearance(item);
}

/** 一件一件按顺序落到索引；同一批里两件进同一个槽整批拒绝。 */
export function resolveEquipChangesFrom(
  equipment: EquipmentSlots,
  rows: readonly WearItem[],
  itemSeqs: readonly ItemSeq[],
): WearOutcome {
  const bySeq = itemsBySeqOf(rows);
  const byName = itemsByNameOf(rows);
  let next: EquipmentSlots = { ...equipment };
  const changes: ResolvedWearChange[] = [];
  const filled = new Set<EquipmentSlot>();
  let affectsAppearance = false;

  for (const itemSeq of itemSeqs) {
    const item = itemBySeq(bySeq, itemSeq);
    const slot = slotOfItem(item);
    if (filled.has(slot)) {
      throw new GameError(
        "invalid_action",
        `${EQUIPMENT_SLOT_LABELS[slot]}槽一次只能穿一件: ${item.name}`,
      );
    }
    const replacedName = next[slot];
    if (replacedName === item.name) {
      throw new GameError("invalid_action", `已经穿着这件道具: ${item.name}`);
    }
    // 先校验大类与槽，再算替换下来的那件。
    const replaced = replacedName === undefined ? undefined : byName.get(replacedName);
    const changeAffects =
      changeAffectsAppearance(item) ||
      (replacedName !== undefined && changeAffectsAppearance(replaced, replaced === undefined));
    next = equipSlot(next, slot, item);
    changes.push({
      kind: "equip",
      slot,
      item,
      ...(replaced === undefined ? {} : { replaced }),
      affectsAppearance: changeAffects,
    });
    filled.add(slot);
    if (changeAffects) {
      affectsAppearance = true;
    }
  }

  return { changes, equipment: next, affectsAppearance };
}

/** 道具序号与槽位都翻成槽；同一个槽说两遍只是同一件事。 */
export function resolveUnequipChangesFrom(
  equipment: EquipmentSlots,
  rows: readonly WearItem[],
  actorName: string,
  input: { itemSeqs?: readonly ItemSeq[]; slots?: readonly EquipmentSlot[] },
): WearOutcome {
  if ((input.itemSeqs?.length ?? 0) === 0 && (input.slots?.length ?? 0) === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.unequip} 需要道具序号或槽位`);
  }

  const bySeq = itemsBySeqOf(rows);
  const byName = itemsByNameOf(rows);
  // 两种寻址先翻成槽，去重后按槽位表执行。
  const targets = new Set<EquipmentSlot>();
  for (const itemSeq of input.itemSeqs ?? []) {
    const item = itemBySeq(bySeq, itemSeq);
    const slot = equippedSlotOf(equipment, item.name);
    if (slot === undefined) {
      throw new GameError("invalid_action", `你身上没有穿着这件道具: ${item.name}`);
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
  for (const slot of EQUIPMENT_SLOTS.filter((candidate) => targets.has(candidate))) {
    const itemName = equipment[slot];
    if (itemName === undefined) {
      continue;
    }
    const item = byName.get(itemName);
    const changeAffects = item === undefined || participatesInAppearance(item);
    changes.push({
      kind: "unequip",
      slot,
      itemName,
      ...(item === undefined ? {} : { item }),
      affectsAppearance: changeAffects,
    });
    next = unequipSlot(next, slot);
    if (changeAffects) {
      affectsAppearance = true;
    }
  }

  return { changes, equipment: next, affectsAppearance };
}

/** 从一个索引到另一个索引的净差量；每个变化的槽最多一笔。 */
export function diffEquipmentChanges(
  current: EquipmentSlots,
  target: EquipmentSlots,
  rows: readonly WearItem[],
): WearOutcome {
  const items = itemsByNameOf(rows);
  const seen = new Set<string>();
  for (const slot of EQUIPMENT_SLOTS) {
    const name = target[slot];
    if (name === undefined) {
      continue;
    }
    if (seen.has(name)) {
      throw new GameError("invalid_action", `一件道具不能同时穿在两个槽: ${name}`);
    }
    seen.add(name);
  }

  const changes: ResolvedWearChange[] = [];
  let next: EquipmentSlots = { ...current };
  let affectsAppearance = false;
  for (const slot of EQUIPMENT_SLOTS) {
    const from = current[slot];
    const to = target[slot];
    if (from === to) {
      continue;
    }
    if (to === undefined) {
      const item = from === undefined ? undefined : items.get(from);
      const changeAffects = item === undefined || participatesInAppearance(item);
      changes.push({
        kind: "unequip",
        slot,
        itemName: from ?? "",
        ...(item === undefined ? {} : { item }),
        affectsAppearance: changeAffects,
      });
      if (from !== undefined) {
        next = unequipSlot(next, slot);
      }
      if (changeAffects) {
        affectsAppearance = true;
      }
      continue;
    }
    const item = itemNamed(items, to);
    if (slotOfItem(item) !== slot) {
      throw new GameError(
        "invalid_action",
        `道具不能放进${EQUIPMENT_SLOT_LABELS[slot]}槽: ${item.name}`,
      );
    }
    const replaced = from === undefined ? undefined : items.get(from);
    const changeAffects =
      participatesInAppearance(item) ||
      (from !== undefined && (replaced === undefined || participatesInAppearance(replaced)));
    next = equipSlot(next, slot, item);
    changes.push({
      kind: "equip",
      slot,
      item,
      ...(replaced === undefined ? {} : { replaced }),
      affectsAppearance: changeAffects,
    });
    if (changeAffects) {
      affectsAppearance = true;
    }
  }
  return { changes, equipment: next, affectsAppearance };
}

export async function resolveEquipChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  itemSeqs: readonly ItemSeq[],
): Promise<WearOutcome> {
  const items = await listActorItems(executor, actorRow.actor.id);
  return resolveEquipChangesFrom(actorRow.actor.equipment, items, itemSeqs);
}

export async function resolveUnequipChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  input: { itemSeqs?: readonly ItemSeq[]; slots?: readonly EquipmentSlot[] },
): Promise<WearOutcome> {
  const items = await listActorItems(executor, actorRow.actor.id);
  return resolveUnequipChangesFrom(actorRow.actor.equipment, items, actorRow.actor.name, input);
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

/** 结构化参数：槽位、道具 id 与替换对象；与 `wearClause` 同一份输入。 */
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

/** 写一次索引；公共事件一件一条，反馈逐句拼起来。 */
export async function applyWearChanges(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  outcome: WearOutcome,
  now: Date,
  trace?: TraceContext,
): Promise<ActionResult> {
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  await setActorEquipment(executor, actor.id, outcome.equipment, now);
  actorRow.actor.equipment = outcome.equipment;

  const lines: string[] = [];
  for (const change of outcome.changes) {
    const clause = wearClause(change);
    await appendPublicMessage(executor, gameId, actor.id, {
      kind: change.kind,
      // 换装不移动，舞台取回合开始时的 `actorRow.stage`。
      stageId: actorRow.stage.id,
      content: `${actor.name}${clause}。`,
      payload: wearPayload(change),
    });
    lines.push(`你${clause}。`);
  }

  // 只写参与外观的变化：旁人观察由写入层按 concealed 跳过，舞台记忆照写。
  const visible = outcome.changes.filter((change) => change.affectsAppearance);
  const firstVisible = visible[0];
  if (firstVisible !== undefined) {
    const observation = {
      actor,
      changes: visible.map((change) => ({ slot: change.slot, action: change.kind })),
    };
    await appendCustomStageObservation(
      executor,
      gameId,
      actorRow.stage.id,
      actor.id,
      (_observerId, address) => renderWear(actorRow.stage, observation, address),
      trace,
    );
    const clauses = observation.changes
      .map(({ slot, action }) => wearPhrase(slot, action))
      .join("，");
    await appendStageMemory(
      executor,
      gameId,
      actorRow.stage.id,
      `# 舞台事件\n${actor.name}${clauses}。`,
      {
        eventKind: firstVisible.kind,
        equipmentSlots: observation.changes.map(({ slot }) => slot),
      },
      trace,
    );
  }

  return { feedback: lines.join("\n"), affectsAppearance: outcome.affectsAppearance };
}
