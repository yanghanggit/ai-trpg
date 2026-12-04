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
} from "../kernel/types";
import { resolveActorItem } from "../lookup";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { loadActorItemByName } from "../persistence/items";
import type { ActorWithStageRow, Executor, ItemRow } from "../persistence/rows";

/**
 * 换装：`equip` 与 `unequip` 共用的那套实现——**不是第三个动作**。
 *
 * 这里没有 `ActionKind`、没有工具、也不能在内容里声明：能提交的只有 `equip` / `unequip`，
 * 两者改的是同一份索引、判的是同一件事（要不要重算外观）、写的是同一句穿脱。
 * 分开各写一份就会漂移，所以解析与落账都收在这里（术语表里「换装 / `wear`」指的是这一套）。
 *
 * 换装只改槽位索引，道具行不动——「换下」不等于「回到背包」，它本来就没离开过背包。
 *
 * 一批可以有多件，但仍是**一个动作**：整批要么全成立，要么一件都不落账。解析因此顺序进行——
 * 后一件看的是前一件改过之后的索引，不是回合开始时的快照；同一批里两件进同一个槽，
 * 结果会取决于数组顺序，所以那一条直接整批拒绝。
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
 * 解析穿上：一件一件按顺序落到索引上。
 *
 * 槽位一律由大类推出；同一批里两件要进同一个槽就整批拒绝——一个槽只放得下一件，
 * 让它「后到的赢」等于把结果交给数组顺序。已经穿着这一件也拒绝：重穿一次不改变任何状态，
 * 不该写事件、不该烧一回合。
 */
export async function resolveEquipChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  itemNames: readonly string[],
): Promise<ResolvedWear> {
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

/**
 * 解析脱下：给道具名或槽位，至少一个，可以混着给。
 *
 * 两种写法指的都是槽——名字按索引反查占着哪一格——所以「同一个槽被说两遍」只是同一件事，
 * 不构成矛盾，不需要像旧的单件形状那样校验「名字与槽一致」。
 *
 * 整批一次读、一次写：索引只在最后落一次，中间态不落库。
 */
export async function resolveUnequipChanges(
  executor: Executor,
  actorRow: ActorWithStageRow,
  input: { itemNames?: readonly string[]; slots?: readonly EquipmentSlot[] },
): Promise<ResolvedWear> {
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
 * 落账一次换装（一批）：索引写一次，公共事件一件一条，反馈逐句拼起来。
 *
 * 一件一条事件是有意的：穿与卸本来就是两句不同的话，合成一句只会更长、更难读；
 * 而索引只有一份，所以只在最后落一次。一个动作 N 条事实不矛盾——`loot` 的多件也只有一条，
 * 那是它想说的话；换装想说的是每一件去了哪个槽。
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
  actorRow.actor.equipment = resolved.equipment;

  const lines: string[] = [];
  for (const change of resolved.changes) {
    const clause = wearClause(change);
    await appendPublicMessage(executor, gameId, actor.id, {
      kind: change.kind,
      stageId: actorRow.stage.id,
      visibility: "stage",
      content: `${actor.name}${clause}。`,
    });
    lines.push(`你${clause}。`);
  }

  return { feedback: lines.join("\n"), affectsAppearance: resolved.affectsAppearance };
}
