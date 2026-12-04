import { GameError } from "../errors";
import {
  equippedSlotOf,
  equipSlot,
  participatesInAppearance,
  slotForItemKind,
  unequipSlot,
} from "../item-state";
import {
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type EquipmentSlots,
  type WearAction,
  type WearTarget,
} from "../kernel/types";
import { resolveActorItem } from "../lookup";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { loadActorItemByName } from "../persistence/items";
import type { ActorWithStageRow, Executor, ItemRow } from "../persistence/rows";
import type { ResolvedWear } from "../settle-plan/types";
import type { ActionResult } from "./registry";

/**
 * 换装：`equip` / `unequip` / `wear` 三个入口共用这一份解析与落账，分开写会漂移。
 *
 * 换装只改槽位索引，道具行不动——「换下」不等于「回到背包」，它本来就没离开过背包。
 *
 * 一批要么全成立、要么一件都不落账，所以整批解析完才写索引。三个入口的区别只在寻址：
 * 命令式按名字或槽（`equip` / `unequip`），目标态按槽写最终状态（`wear`）。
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
    throw new GameError("invalid_action", "unequip 需要道具名或槽位");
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

/**
 * 目标态换装：逐格与此刻比对，只留真的会变的那些；按槽位表顺序走，不随 JSON 键序变。
 *
 * 换下的那件也参与外观判定——换下之后外观输入里就没有它了。
 */
export async function resolveWearChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  slots: WearTarget,
): Promise<WearOutcome> {
  const actorId = actorRow.actor.id;
  const current = actorRow.actor.equipment;
  let equipment: EquipmentSlots = { ...current };
  const changes: ResolvedWearChange[] = [];
  let affectsAppearance = false;

  for (const slot of EQUIPMENT_SLOTS) {
    if (!(slot in slots)) {
      continue;
    }
    const target = slots[slot] ?? null;
    const wornName = current[slot];

    if (target === null) {
      // 这一格空着：本来就空，属于「没变」的一部分。
      if (wornName === undefined) {
        continue;
      }
      const item = await loadActorItemByName(executor, actorId, wornName);
      changes.push({
        kind: "unequip",
        slot,
        itemName: wornName,
        ...(item === undefined ? {} : { item }),
      });
      equipment = unequipSlot(equipment, slot);
      if (item === undefined || participatesInAppearance(item)) {
        affectsAppearance = true;
      }
      continue;
    }

    // 已经穿着这一件：目标态与此刻一致，忽略而不是拒绝。
    if (wornName === target) {
      continue;
    }
    const item = await resolveActorItem(executor, actorId, target);
    // 大类与槽必须对得上：这是「一个槽放什么」的唯一一行规则。
    equipment = equipSlot(equipment, slot, item);
    const replaced =
      wornName === undefined ? undefined : await loadActorItemByName(executor, actorId, wornName);
    changes.push({
      kind: "equip",
      slot,
      item,
      ...(replaced === undefined ? {} : { replaced }),
    });
    if (
      participatesInAppearance(item) ||
      (replaced !== undefined && participatesInAppearance(replaced))
    ) {
      affectsAppearance = true;
    }
  }

  if (changes.length === 0) {
    throw new GameError("invalid_action", "这身没变：没有一格要穿或要脱");
  }
  return { changes, equipment, affectsAppearance };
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
      stageId: actorRow.stage.id,
      visibility: "stage",
      content: `${actor.name}${clause}。`,
    });
    lines.push(`你${clause}。`);
  }

  return { feedback: lines.join("\n"), affectsAppearance: outcome.affectsAppearance };
}

// ---------------------------------------------------------------- 目标态动作（玩家）

/** 解析目标状态；解析期不碰数据库，名字对不对要等 `resolveWear`。 */
export function parseWear(args: Record<string, unknown>): WearAction {
  const raw = args.slots;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new GameError("invalid_action", "wear 的 slots 必须是槽位对象");
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) {
    throw new GameError("invalid_action", "wear 至少要改一个槽位");
  }
  const slots: WearTarget = {};
  for (const [key, value] of entries) {
    if (!(EQUIPMENT_SLOTS as readonly string[]).includes(key)) {
      throw new GameError("invalid_action", `未知的装备槽位: ${key}`);
    }
    slots[key as EquipmentSlot] = parseSlotTarget(key, value);
  }
  return { kind: "wear", slots };
}

function parseSlotTarget(slot: string, raw: unknown): string | null {
  if (raw === null) {
    return null;
  }
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name.length === 0) {
    throw new GameError("invalid_action", `wear 的 ${slot} 要么给道具名，要么给 null（空这一格）`);
  }
  return name;
}

export async function resolveWear(
  executor: Executor,
  actorRow: ActorWithStageRow,
  action: WearAction,
): Promise<ResolvedWear> {
  const outcome = await resolveWearChanges(executor, actorRow, action.slots);
  return { kind: "wear", action, stage: actorRow.stage, wear: outcome };
}

export async function applyWear(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedWear,
  now: Date,
): Promise<ActionResult> {
  return applyWearChanges(executor, gameId, actorRow, resolved.wear, now);
}
