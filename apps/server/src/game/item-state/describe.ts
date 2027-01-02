/**
 * 道具与穿戴的文本投影：同一份状态，给模型看的样子。
 *
 * 只做投影：不查库、不裁决。旁人、舞台区域与尸体掉落只展示基础行，不露词缀文本；
 * 自己的道具索引带借出动作，细节再展开词缀。
 */

import { GAMEPLAY_RULES } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { STAT_LABELS } from "@ai-trpg/engine/stats";
import { ACTION_NAMES, ACTION_SUMMARIES, MULTI_TARGET_ACTION_KINDS } from "../actions/catalog";
import type { CarriedActionKind } from "../kernel/actor-action";
import type { ActorState } from "../kernel/actor-state";
import { renderAffixContent } from "../kernel/affix-content";
import { affixesFor, affixMode } from "../kernel/affixes";
import { EQUIPMENT_SLOT_LABELS, EQUIPMENT_SLOTS, ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemState } from "../kernel/item-state";
import { combatReadoutOf } from "../values/readout";
import { participatesInAppearance } from "./project";
import {
  equippedSlotOf,
  type ItemAffordance,
  itemAffordances,
  itemHeldActions,
  itemSlotActions,
} from "./slots";

/** 道具文本投影：外观必写，特殊描述可选；清单、查看与详情共用这一份。 */
export function describeItemText(item: Pick<ItemState, "look" | "description">): string {
  return `外观：${item.look}${item.description === undefined ? "" : `｜描述：${item.description}`}`;
}

/** 道具的完整细节行：名字、序号、种类、数量与穿戴标记，加外观、描述、读数与可用动作。 */
export function describeItemDetailLine(item: ItemState, worn: boolean): string {
  const wornNote = worn ? "，已穿戴" : "";
  // 大类写中文名：模型读的是同一套词表，不该在中文里夹一个英文枚举。
  return `- ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}，count ${item.count}${wornNote}）：${describeItemBrief(item, { worn })}`;
}

/** 观测类道具的细节行：名字、序号、种类与数量，加完整描述与读数。 */
export function describeObservedItemDetail(item: ItemState): string {
  return `- ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}，count ${item.count}）：${describeItemBrief(item)}`;
}

/** 动作名、摘要与上限都取自动作表，和工具、任务提示词同源。 */
function describeAffordance(item: ItemState, kind: CarriedActionKind): string {
  const capNote = MULTI_TARGET_ACTION_KINDS.some((candidate) => candidate === kind)
    ? `，一次最多 ${item.maxTargets} 个目标`
    : "";
  return `${ACTION_NAMES[kind]}——${ACTION_SUMMARIES[kind]}${capNote}`;
}

/** 槽位动作跟着穿戴走，持有动作（`use` / `fit`）只看是否带在身上。 */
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

/** 道具行的外观与读数；随身道具、查看与舞台挂载共用这一份投影。 */
export function describeItemBrief(item: ItemState, options: { worn?: boolean } = {}): string {
  const notes = describeItemNotes(item, options);
  const suffix = notes.length === 0 ? "" : `（${notes.join("｜")}）`;
  return `${describeItemText(item)}${suffix}`;
}

/** 自己道具的索引行：名字类信息，不含描述、读数与外观文本。 */
export function describeItemIndexOwn(item: ItemState, worn: boolean): string {
  const wornNote = worn ? "，已穿戴" : "";
  return `- ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}，count ${item.count}${wornNote}）`;
}

/** 观测类道具（舞台挂载、旁人、尸体掉落道具）的索引：名字类与指认。 */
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
    describeItemDetailLine(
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

/** 道具能借出的动作标签（索引用）：说明装备后/携带才能用，不写词缀文本。 */
function describeAffordanceTags(affordances: readonly ItemAffordance[]): string[] {
  const tags: string[] = [];
  const slotActive = affordances
    .filter((affordance) => affordance.borrowedAs === "slot" && affordance.active)
    .map((affordance) => ACTION_NAMES[affordance.kind]);
  const slotInactive = affordances
    .filter((affordance) => affordance.borrowedAs === "slot" && !affordance.active)
    .map((affordance) => ACTION_NAMES[affordance.kind]);
  if (slotActive.length > 0) {
    tags.push(`已可用 ${slotActive.join("、")}`);
  }
  if (slotInactive.length > 0) {
    tags.push(`装备后可用 ${slotInactive.join("、")}`);
  }
  const held = affordances
    .filter((affordance) => affordance.borrowedAs === "held")
    .map((affordance) => ACTION_NAMES[affordance.kind]);
  if (held.length > 0) {
    tags.push(`携带可用 ${held.join("、")}`);
  }
  return tags;
}

/** 自己道具的索引清单：名字类信息加借出动作标签。 */
export function describeOwnItemIndex(actor: Pick<ActorState, "items" | "equipment">): string {
  if (actor.items.length === 0) {
    return "道具：无";
  }
  const lines = actor.items.map((item) => {
    const worn = equippedSlotOf(actor.equipment, item.seq) !== undefined;
    const tags = describeAffordanceTags(itemAffordances(actor, item));
    const suffix = tags.length === 0 ? "" : `：${tags.join("；")}`;
    return `${describeItemIndexOwn(item, worn)}${suffix}`;
  });
  return `道具：\n${lines.join("\n")}`;
}

function describeItemOwnStats(item: ItemState): string | undefined {
  const parts: string[] = [];
  if (item.stats.damage > 0) {
    parts.push(`${STAT_LABELS.damage} ${item.stats.damage}`);
  }
  if (item.stats.block > 0) {
    parts.push(`${STAT_LABELS.block} ${item.stats.block}`);
  }
  return parts.length === 0 ? undefined : parts.join("，");
}

/** 自己道具的细节：基础行、非零读数、借出动作及该动作声明的词缀文本。 */
export function describeOwnItemDetail(
  actor: ActorState,
  item: ItemState,
  rules: GameplayRules = GAMEPLAY_RULES,
): string {
  const wornNote = equippedSlotOf(actor.equipment, item.seq) === undefined ? "" : "，已穿戴";
  const lines = [
    `- ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}，count ${item.count}${wornNote}）`,
    `  ${describeItemText(item)}`,
  ];
  const stats = describeItemOwnStats(item);
  if (stats !== undefined) {
    lines.push(`  ${stats}`);
  }
  // 占位符按结算读数渲染：动用这件道具时的出手者读数。
  const readout = combatReadoutOf(actor, rules, { mode: "armed", instrument: item }).stats;
  for (const affordance of itemAffordances(actor, item)) {
    const prefix =
      affordance.borrowedAs === "held" ? "携带可用" : affordance.active ? "已可用" : "装备后可用";
    lines.push(`  ${prefix}：${ACTION_NAMES[affordance.kind]}`);
    for (const affix of affixesFor(item, affordance.kind)) {
      const content =
        affixMode(affix) === "agent"
          ? affix.content
          : renderAffixContent({ stats: readout, item, affix, rules });
      lines.push(`    - [${affix.name}]${content}`);
    }
  }
  return lines.join("\n");
}

/** 尸体掉落道具的观察投影：空清单返回空串，非空块整体缩进，挂在尸体行下。 */
export function describeDroppedItems(items: readonly ItemState[]): string {
  if (items.length === 0) {
    return "";
  }
  return describeItemList("掉落道具", items)
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

/** 尸体掉落道具的索引投影：名字类加序号与数量。 */
export function describeDroppedIndexItems(items: readonly ItemState[]): string {
  if (items.length === 0) {
    return "";
  }
  const lines = items.map((item) => `  - ${describeItemIndexObserved(item, { count: true })}`);
  return ["掉落道具：", ...lines].join("\n");
}

export function describeEquipment(actor: Pick<ActorState, "equipment" | "items">): string {
  const bySeq = new Map(actor.items.map((item) => [item.seq, item]));
  const lines = EQUIPMENT_SLOTS.flatMap((slot) => {
    const seq = actor.equipment[slot];
    if (seq === undefined) {
      return [];
    }
    const item = bySeq.get(seq);
    const label = item === undefined ? `道具 ${seq}` : `${item.name}（道具序号 ${seq}）`;
    return [`- ${EQUIPMENT_SLOT_LABELS[slot]}：${label}`];
  });
  return lines.length === 0 ? "穿戴：无" : `穿戴：\n${lines.join("\n")}`;
}

/**
 * 同舞台角色名单里的穿戴摘要：一行只列已穿戴的槽位。
 *
 * 只列别人被动看得见的穿戴：不参与外观的饰品不进名单——它的可见性由内容决定，
 * 想知道就得主动 `examine`。没穿东西时返回空串。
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
