import type { EquipmentSlot } from "./item-kinds";

/**
 * 一条事件的受众：舞台公开或只有当事人知道，与是否入账、是否写记忆无关。
 *
 * 公共事件行不存它，由 `messageAudienceOf` 按 `kind` 现算；
 * 观察 metadata 里的同名字段是另一件事——那个观察者收到了什么。
 */
export type MessageVisibility = "stage" | "private";

/**
 * 公共事件的结构化附加参数（`game_messages.payload`）。
 *
 * 只放 `content` 读不出来、客户端又需要的东西（起止、槽位、id、数值）；名字与台词以
 * `content` 为准，不重复。数值可以进——公共事件是上帝视角。
 *
 * 一层平铺的标量，不做嵌套：客户端与 SQL 都直接读一层。
 *
 * `kind` 归业务，存储层不枚举；这里只登记哪些 kind 已经定下形状——登记过的写侧强制给齐
 * （见 `PublicMessage`），没登记的可省。给某个 kind 加字段就在这里加。
 */
export type MessagePayloadValue = string | number | boolean | null;
export type MessagePayload = Record<string, MessagePayloadValue>;

/**
 * 换装事件（`equip` / `unequip`）的参数。
 *
 * 名字是当时的快照：道具之后改名或删除，客户端仍播得出来。
 */
export type WearMessagePayload = {
  slot: EquipmentSlot;
  itemName: string;
  /** 读不到道具行时缺省；`itemName` 仍然够播，只是不指向具体一行。 */
  itemId?: string;
  replacedItemName?: string;
  replacedItemId?: string;
};

/** 舞台迁移事件（`move` / `teleport`）的参数：行上的 `stageId` 只记目的地，起点在这里。 */
export type RelocationMessagePayload = {
  fromStageId: string;
  toStageId: string;
};

/** 普通移动的两端通道口；名字是落账时的快照。 */
export type MoveMessagePayload = RelocationMessagePayload & {
  fromAnchorKey: string;
  fromAnchorName: string;
  toAnchorKey: string;
  toAnchorName: string;
};

/** 已经定下形状的 kind：写侧按它校验，客户端按它读。 */
export type MessagePayloadByKind = {
  move: MoveMessagePayload;
  teleport: RelocationMessagePayload;
  equip: WearMessagePayload;
  unequip: WearMessagePayload;
};
