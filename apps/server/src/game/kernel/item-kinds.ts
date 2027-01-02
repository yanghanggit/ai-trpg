/** 道具大类的唯一清单；类型、内容校验与快照恢复同源读取。 */
export const ITEM_KINDS = [
  "weapon",
  "armor",
  "accessory",
  "consumable",
  "special",
  "material",
  "currency",
  "scenery",
] as const;

/** 道具大类；每个大类对应一个运行时子类。 */
export type ItemKind = (typeof ITEM_KINDS)[number];

/**
 * 道具大类的展示名；枚举改了这里跟着变，渲染与契约都读这一份。
 *
 * 三个可穿戴大类与它们的槽同名（武器 / 护甲 / 饰品），所以「大类」与「槽」不用翻译。
 * 「装备」是这三类共有的上位说法，只出现在槽位集合、穿戴索引与 `equip` / `unequip` 上。
 */
export const ITEM_KIND_LABELS: Record<ItemKind, string> = {
  weapon: "武器",
  armor: "护甲",
  accessory: "饰品",
  consumable: "消耗品",
  special: "特殊道具",
  material: "材料",
  currency: "货币",
  scenery: "布景",
};

/** 可堆叠大类：同作用域同类的道具合并计数为一行；其余大类不合并，每个实例各占一行。 */
export function isStackableKind(kind: ItemKind): boolean {
  return kind === "consumable" || kind === "material" || kind === "currency";
}

export function isEquipmentKind(kind: ItemKind): kind is "weapon" | "armor" | "accessory" {
  return kind === "weapon" || kind === "armor" || kind === "accessory";
}

/**
 * actor 的穿戴槽：槽里只记录道具实例序号，道具自身不知道被谁穿戴。
 * 开发期只保留一武器、一护甲（合并副手/头/身体/足部）、一饰品。
 */
export const EQUIPMENT_SLOTS = ["weapon", "armor", "accessory"] as const;

export type EquipmentSlot = (typeof EQUIPMENT_SLOTS)[number];

export type EquipmentSlots = Partial<Record<EquipmentSlot, number>>;

/** 快照里的穿戴项；道具之后可能改名或删除，所以必须存当时的副本。 */
export type AppearanceWornItem = {
  slot: EquipmentSlot;
  itemId: string;
  name: string;
  kind: ItemKind;
  look: string;
};

/** 参与外观的状态效果：只取看得见的那一句；时长不进公式。 */
export type AppearanceVisibleStatusEffect = {
  key: string;
  name: string;
  appearance: string;
};

/** 当前可见外观：id 用于追溯来源，text 是最终渲染值。 */
export type AppearanceState = {
  id: string;
  text: string;
};

/**
 * 情景条件：一个 actor 非穿戴的可见状态，只有一段文字。
 *
 * 它由一次借目标记忆的推理写下，外观与掉落都只读它；活着的人没有这一行。
 * 死亡与否由 `hp` 判定，这里只存细节。
 */
export type ConditionState = {
  id: string;
  text: string;
};

/** 外观动态那一格的来源：由状态效果的可见文本合成，或由调用方直接给一段。 */
export type AppearanceVisibleState = { kind: "statusEffects" } | { kind: "given"; text: string };

export const EQUIPMENT_SLOT_LABELS: Record<EquipmentSlot, string> = {
  weapon: "武器",
  armor: "护甲",
  accessory: "饰品",
};

/** 可穿戴大类与槽一一对应，且同名；反查因此不需要翻译表。 */
export const EQUIPMENT_SLOT_KINDS: Record<EquipmentSlot, readonly ItemKind[]> = {
  weapon: ["weapon"],
  armor: ["armor"],
  accessory: ["accessory"],
};
