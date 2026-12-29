/**
 * 道具与穿戴的文本投影：同一份状态，给模型看的样子。
 *
 * 只做投影：不查库、不裁决。同一件道具会被自己、旁人、舞台区域与尸体掉落背包读到，
 * 渲染只留这一份，免得各处说法不一致。
 */

import { STAT_LABELS } from "@ai-trpg/engine/stats";
import type { ActorState } from "../kernel/actor-state";
import { EQUIPMENT_SLOT_LABELS, EQUIPMENT_SLOTS, ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemState } from "../kernel/item-state";
import { participatesInAppearance } from "./project";

/** 材料的来源只对 material 有意义。 */
export function itemSourceNote(item: ItemState): string {
  return item.kind === "material" && item.source ? `，源自 ${item.source}` : "";
}

/** 道具文本投影：外观必写，特殊描述可选；清单、查看与详情共用这一份。 */
export function describeItemText(item: Pick<ItemState, "look" | "description">): string {
  return `外观：${item.look}${item.description === undefined ? "" : `｜描述：${item.description}`}`;
}

function describeItemLine(item: ItemState, worn: boolean): string {
  const { damage, block } = item.stats;
  const notes: string[] = [];
  if (damage > 0 || block > 0) {
    notes.push(`${STAT_LABELS.damage} ${damage}`, `${STAT_LABELS.block} ${block}`);
  }
  // 道具提供的动作只在穿戴时生效；写出来，模型才知道能否挥击、卸下会失去什么。
  if (item.actions.length > 0) {
    notes.push(`提供 ${item.actions.join("、")}`);
  }
  const stats = notes.length > 0 ? `（${notes.join("，")}）` : "";
  const wornNote = worn ? "，已穿戴" : "";
  // 大类写中文名：模型读的是同一套词表，不该在中文里夹一个英文枚举。
  return `- ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}，count ${item.count}${itemSourceNote(item)}${wornNote}）：${describeItemText(item)}${stats}`;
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
