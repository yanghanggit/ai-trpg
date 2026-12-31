/**
 * 道具与穿戴的文本投影：同一份状态，给模型看的样子。
 *
 * 只做投影：不查库、不裁决。同一件道具会被自己、旁人、舞台区域与尸体掉落背包读到，
 * 渲染只留这一份，免得各处说法不一致。
 */

import { STAT_LABELS } from "@ai-trpg/engine/stats";
import { ACTION_NAMES, ACTION_SUMMARIES, MULTI_TARGET_ACTION_KINDS } from "../actions";
import type { CarriedActionKind } from "../kernel/actor-action";
import type { ActorState } from "../kernel/actor-state";
import { EQUIPMENT_SLOT_LABELS, EQUIPMENT_SLOTS, ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemState } from "../kernel/item-state";
import { participatesInAppearance } from "./project";
import { itemHeldActions, itemSlotActions } from "./slots";

/** 道具文本投影：外观必写，特殊描述可选；清单、查看与详情共用这一份。 */
export function describeItemText(item: Pick<ItemState, "look" | "description">): string {
  return `外观：${item.look}${item.description === undefined ? "" : `｜描述：${item.description}`}`;
}

function describeItemLine(item: ItemState, worn: boolean): string {
  const wornNote = worn ? "，已穿戴" : "";
  // 大类写中文名：模型读的是同一套词表，不该在中文里夹一个英文枚举。
  return `- ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}，count ${item.count}${wornNote}）：${describeItemBrief(item, { worn })}`;
}

/** 动作名、摘要与上限都取自动作表，和工具、任务提示词同源。 */
function describeAffordance(item: ItemState, kind: CarriedActionKind): string {
  const capNote = MULTI_TARGET_ACTION_KINDS.some((candidate) => candidate === kind)
    ? `，一次最多 ${item.maxTargets} 个目标`
    : "";
  return `${ACTION_NAMES[kind]}——${ACTION_SUMMARIES[kind]}${capNote}`;
}

/** 槽位动作跟着穿戴走，持有动作（`use`）只看是否带在身上。 */
function describeItemAffordances(item: ItemState, worn: boolean): string[] {
  const notes: string[] = [];
  const slotActions = itemSlotActions(item);
  if (slotActions.length > 0) {
    const prefix = worn ? "已可用" : "装备后可用";
    notes.push(
      `${prefix}：${slotActions.map((kind) => describeAffordance(item, kind)).join("；")}`,
    );
  }
  const heldActions = itemHeldActions(item);
  if (heldActions.length > 0) {
    notes.push(
      `携带即可用：${heldActions.map((kind) => describeAffordance(item, kind)).join("；")}`,
    );
  }
  return notes;
}

/** 空数组表示没有可写的读数。 */
function describeItemNotes(item: ItemState, options: { worn?: boolean } = {}): string[] {
  const notes: string[] = [];
  const { damage, block } = item.stats;
  if (damage > 0 || block > 0) {
    notes.push(`${STAT_LABELS.damage} ${damage}，${STAT_LABELS.block} ${block}`);
  }
  notes.push(...describeItemAffordances(item, options.worn === true));
  return notes;
}

/** 道具行的外观与读数；背包、查看与舞台挂载共用这一份投影。 */
export function describeItemBrief(item: ItemState, options: { worn?: boolean } = {}): string {
  const notes = describeItemNotes(item, options);
  const suffix = notes.length === 0 ? "" : `（${notes.join("｜")}）`;
  return `${describeItemText(item)}${suffix}`;
}

/** 道具的功能部分：描述、读数与可用动作；外观文本不进索引。 */
function describeItemFunction(item: ItemState, options: { worn?: boolean } = {}): string {
  const notes = describeItemNotes(item, options);
  const text = item.description === undefined ? "" : `描述：${item.description}`;
  const suffix = notes.length === 0 ? "" : `（${notes.join("｜")}）`;
  return `${text}${suffix}`;
}

/** 自己道具的索引行：名字类信息加功能信息，不含外观文本。 */
export function describeItemIndexOwn(item: ItemState, worn: boolean): string {
  const wornNote = worn ? "，已穿戴" : "";
  const meta = `道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}，count ${item.count}${wornNote}`;
  const fn = describeItemFunction(item, { worn });
  return fn.length === 0 ? `- ${item.name}（${meta}）` : `- ${item.name}（${meta}）：${fn}`;
}

/** 观测类道具（舞台挂载、旁人、尸体掉落背包）的索引：名字类与指认。 */
export function describeItemIndexObserved(
  item: ItemState,
  options: { count?: boolean } = {},
): string {
  const countNote = options.count === true ? `，count ${item.count}` : "";
  return `${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}${countNote}）`;
}

function describeItemList(
  label: string,
  items: readonly ItemState[],
  equipment?: ActorState["equipment"],
): string {
  if (items.length === 0) {
    return `${label}：无`;
  }
  const lines = items.map((item) =>
    describeItemLine(
      item,
      equipment !== undefined && Object.values(equipment).some((seq) => seq === item.seq),
    ),
  );
  return `${label}：
${lines.join("\n")}`;
}

export function describeItems(actor: Pick<ActorState, "items" | "equipment">): string {
  return describeItemList("道具", actor.items, actor.equipment);
}

/** 自己道具的索引清单：外观文本留给细节层。 */
export function describeOwnItemIndex(actor: Pick<ActorState, "items" | "equipment">): string {
  if (actor.items.length === 0) {
    return "道具：无";
  }
  const lines = actor.items.map((item) =>
    describeItemIndexOwn(
      item,
      Object.values(actor.equipment).some((seq) => seq === item.seq),
    ),
  );
  return `道具：\n${lines.join("\n")}`;
}

/** 尸体掉落背包的观察投影：空背包返回空串，非空块整体缩进，挂在尸体行下。 */
export function describeDropBagItems(items: readonly ItemState[]): string {
  if (items.length === 0) {
    return "";
  }
  return describeItemList("掉落背包", items)
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

/** 尸体掉落背包的索引投影：名字类加序号与数量。 */
export function describeDropBagIndexItems(items: readonly ItemState[]): string {
  if (items.length === 0) {
    return "";
  }
  const lines = items.map((item) => `  - ${describeItemIndexObserved(item, { count: true })}`);
  return ["掉落背包：", ...lines].join("\n");
}

export function describeEquipment(actor: Pick<ActorState, "equipment" | "items">): string {
  const bySeq = new Map(actor.items.map((item) => [item.seq, item]));
  const lines = EQUIPMENT_SLOTS.flatMap((slot) => {
    const seq = actor.equipment[slot];
    if (seq === undefined) {
      return [];
    }
    const item = bySeq.get(seq);
    return [`- ${EQUIPMENT_SLOT_LABELS[slot]}：${item?.name ?? `道具 ${seq}`}`];
  });
  return lines.length === 0 ? "穿戴：无" : `穿戴：\n${lines.join("\n")}`;
}

/**
 * 同舞台角色名单里的穿戴摘要：一行只列已穿戴的槽位。
 *
 * 只列别人被动看得见的穿戴：不参与外观的饰品不进名单——它的可见性由内容决定，
 * 想知道就得主动 `inspect`。没穿东西时返回空串。
 */
export function describeEquipmentBrief(actor: Pick<ActorState, "equipment" | "items">): string {
  const bySeq = new Map(actor.items.map((item) => [item.seq, item]));
  return EQUIPMENT_SLOTS.flatMap((slot) => {
    const seq = actor.equipment[slot];
    if (seq === undefined) {
      return [];
    }
    // 道具行缺失是数据不一致；宁可照旧列出，也不要因为查不到就悄悄隐藏穿戴。
    const item = bySeq.get(seq);
    return item === undefined || participatesInAppearance(item)
      ? [`${EQUIPMENT_SLOT_LABELS[slot]}：${item?.name ?? `道具 ${seq}`}`]
      : [];
  }).join("；");
}
