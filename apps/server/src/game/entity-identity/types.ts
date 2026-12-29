/** 定义身份：同类型内 key 与 name 各自唯一。 */

export const IDENTITY_KINDS = [
  "world",
  "stage",
  "gate",
  "zone",
  "actor",
  "affix",
  "statusEffect",
] as const;

export type IdentityKind = (typeof IDENTITY_KINDS)[number];

export const IDENTITY_KIND_LABELS: Record<IdentityKind, string> = {
  world: "世界",
  stage: "舞台",
  gate: "通路",
  zone: "区域",
  actor: "角色",
  affix: "词缀",
  statusEffect: "状态效果",
};

/** 一份定义的 key/name 对。 */
export type IdentityEntry = {
  kind: IdentityKind;
  key: string;
  name: string;
  normalizedName: string;
  /** 内容路径或数据库位置。 */
  path: (string | number)[];
  /** 名字作用域；区域与通路按所属舞台 key 分组，其它类型全局共用空作用域。 */
  scope?: string;
  /** 数据库实体 id；内容层没有。 */
  entityId?: string;
};

export type IdentityCollisionReason = "name" | "key";

export type IdentityCollision = {
  kind: IdentityKind;
  reason: IdentityCollisionReason;
  key: string;
  name: string;
  normalizedName: string;
  entries: IdentityEntry[];
};

export type IdentityDuplicateReason = "same-definition";

/** 同一份定义的多个实例。 */
export type IdentityDuplicate = {
  normalizedName: string;
  name: string;
  reason: IdentityDuplicateReason;
  entries: IdentityEntry[];
};

export type IdentityAudit = {
  entries: IdentityEntry[];
  collisions: IdentityCollision[];
  allowed: IdentityDuplicate[];
};
