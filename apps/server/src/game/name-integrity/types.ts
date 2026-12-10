/** 名字判重的作用域、定义身份与审计结果。 */

export const NAME_ENTRY_KINDS = [
  "world",
  "stage",
  "actor",
  "item",
  "affix",
  "statusEffect",
] as const;

export type NameEntryKind = (typeof NAME_ENTRY_KINDS)[number];

/** 全局名字表只收非道具。 */
export type GlobalNameKind = Exclude<NameEntryKind, "item">;

export const NAME_KIND_LABELS: Record<NameEntryKind, string> = {
  world: "世界",
  stage: "舞台",
  actor: "角色",
  item: "道具",
  affix: "词缀",
  statusEffect: "状态效果",
};

/** 一条展示名；`definitionKey` 相同即同一个定义。 */
export type NameEntry = {
  kind: NameEntryKind;
  name: string;
  normalizedName: string;
  /** `global` 或 `item:actor:<id>` / `item:stage:<id>:anchor:<key>`。 */
  scope: string;
  definitionKey: string;
  /** 内容路径或数据库位置。 */
  path: (string | number)[];
  /** 数据库实体 id；内容层没有。 */
  entityId?: string;
};

export type NameCollisionReason = "global" | "item-scope" | "item-vs-global";

export type NameCollision = {
  normalizedName: string;
  name: string;
  reason: NameCollisionReason;
  entries: NameEntry[];
};

export type NameDuplicateReason = "same-definition" | "item-scope";

/** 合法重名：同一份定义的多个实例，或不同作用域的同名道具。 */
export type NameDuplicate = {
  normalizedName: string;
  name: string;
  reason: NameDuplicateReason;
  entries: NameEntry[];
};

export type NameAudit = {
  entries: NameEntry[];
  collisions: NameCollision[];
  allowed: NameDuplicate[];
};

export function isGlobalNameKind(kind: NameEntryKind): kind is GlobalNameKind {
  return kind !== "item";
}
