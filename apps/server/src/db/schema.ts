import { EMBEDDING_DIMENSIONS } from "@ai-trpg/embedding/constants";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import type { Stats } from "@ai-trpg/engine/stats";
import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import type { CarriedActionKind, DeclaredActionKind } from "../game/kernel/actor-action";
import type { AffixesByTriggerKind } from "../game/kernel/affixes";
import type { CorpseTaskStatus } from "../game/kernel/corpse-task";
import type { GameStatus } from "../game/kernel/game-state";
import type { EquipmentSlots, ItemKind } from "../game/kernel/item-kinds";
import type { Item } from "../game/kernel/item-state";
import type { MessagePayload } from "../game/kernel/message-payload";
import type { WorldActionKind } from "../game/kernel/plan/world";
import type {
  RoundStatus,
  RoundTurnKind,
  TurnOrderLayout,
  TurnOrderSnapshot,
} from "../game/kernel/round";
import type { StageActionKind } from "../game/kernel/stage-action";
import type { StageGateState, TraversalState } from "../game/kernel/stage-gate";
import type { StageOpeningBriefingEntry } from "../game/kernel/stage-state";
import type { StageZoneState } from "../game/kernel/stage-zone";
import type { StatusEffect } from "../game/kernel/status-effects";
import type { FunctionPrompts } from "../game/kernel/world-function";
import type { AppearanceInput } from "../game/persistence/appearances";
import type { DialogueActionKind, DialogueCategory } from "../game/persistence/dialogue-blocks";
import type {
  TurnPlanKind,
  TurnPlanMeta,
  TurnPlanPayload,
  TurnPlanStatus,
} from "../game/persistence/plans";
import type { JobStatus } from "../jobs/types";
import type { RagMetadata } from "../rag/types";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/**
 * 基础设施元数据。用于开发期 seed / schema 探针，
 * 不承载游戏领域状态。
 */
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<JsonValue>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const games = pgTable(
  "games",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 对外引用名：URL / CLI 里代替 id 的短名，仅在同一局主内唯一。 */
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    /** 生命周期：active 进行中，closed 由运维关闭；没有叙事收尾状态。 */
    status: text("status").$type<GameStatus>().notNull().default("active"),
    /** 运维关闭的时间；active 局为空。 */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** 关闭这一局的运维用户名快照；active 局为空。 */
    closedBy: text("closed_by"),
    /** 运维关闭的原因；active 局为空。 */
    closeReason: text("close_reason"),
    /** 局主放弃存档的时间；局主不再可见，运维保留访问。 */
    abandonedAt: timestamp("abandoned_at", { withTimezone: true }),
    contentVersion: text("content_version").notNull(),
    version: integer("version").notNull().default(0),
    /**
     * 回合时刻：每落账一个回合（任何一层）+1，0 是开局。
     *
     * 它回答「这是这个回合制世界的第几刻」，与墙钟时间、变更版本、回合顺位进度都无关。
     * 只在回合落账的写事务里推进；被拒的回合不推进。
     */
    turnClock: integer("turn_clock").notNull().default(0),
    /**
     * 行动轮时刻：每收一个行动轮 +1，0 是开局。
     *
     * 只在行动轮从进行中转成收轮时推进，与回合时刻、变更版本独立。
     */
    roundClock: integer("round_clock").notNull().default(0),
    /** 本局实体序号的当前值；world / stage / actor / item 共用。 */
    entitySeq: integer("entity_seq").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("games_owner_slug_unique").on(table.ownerId, table.slug)],
);

/** 一局的玩家；当前每局一条（`game_players_game_unique`）。 */
export const gamePlayers = pgTable(
  "game_players",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("game_players_game_unique").on(table.gameId)],
);

/** 定义身份：同类型内 key 与规范化名字各自唯一，跨类型可重复；诞生时插入，不更新。 */
export const worldIdentities = pgTable(
  "world_identities",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    entityId: uuid("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.key] }),
    uniqueIndex("world_identities_name_unique").on(table.gameId, table.normalizedName),
  ],
);

export const stageIdentities = pgTable(
  "stage_identities",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    entityId: uuid("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.key] }),
    uniqueIndex("stage_identities_name_unique").on(table.gameId, table.normalizedName),
  ],
);

/** 通路身份：key 存全局身份路径 `<stage-key>/<gate-key>`，name 按舞台作用域唯一。 */
export const gateIdentities = pgTable(
  "gate_identities",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** 名字作用域：所属舞台 key（局部 key 的路径前缀）。 */
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    entityId: uuid("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.key] }),
    uniqueIndex("gate_identities_name_unique").on(table.gameId, table.scope, table.normalizedName),
  ],
);

/** 区域身份：key 存全局身份路径 `<stage-key>/<zone-key>`，name 按舞台作用域唯一。 */
export const zoneIdentities = pgTable(
  "zone_identities",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** 名字作用域：所属舞台 key（局部 key 的路径前缀）。 */
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    entityId: uuid("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.key] }),
    uniqueIndex("zone_identities_name_unique").on(table.gameId, table.scope, table.normalizedName),
  ],
);

export const actorIdentities = pgTable(
  "actor_identities",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    entityId: uuid("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.key] }),
    uniqueIndex("actor_identities_name_unique").on(table.gameId, table.normalizedName),
  ],
);

export const affixIdentities = pgTable(
  "affix_identities",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    entityId: uuid("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.key] }),
    uniqueIndex("affix_identities_name_unique").on(table.gameId, table.normalizedName),
  ],
);

export const statusEffectIdentities = pgTable(
  "status_effect_identities",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    entityId: uuid("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.key] }),
    uniqueIndex("status_effect_identities_name_unique").on(table.gameId, table.normalizedName),
  ],
);

/** 道具身份只记插入：不建唯一约束、不查重、不阻挡。 */
export const itemIdentities = pgTable("item_identities", {
  gameId: uuid("game_id")
    .notNull()
    .references(() => games.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  entityId: uuid("entity_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const worlds = pgTable(
  "worlds",
  {
    id: uuid("id").primaryKey(),
    /** 本局内唯一的排序号；身份仍用 id。 */
    seq: integer("seq").notNull().default(0),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** 剧本稳定标识；知识库 collection 用它寻址，不随展示名变化。 */
    key: text("key").notNull(),
    profile: text("profile").notNull(),
    worldPremise: text("world_premise").notNull(),
    globalRules: text("global_rules").notNull(),
    /** 开局定档的世界职能宪法：职能 → 完整 system prompt；与 global_rules 一样是快照。 */
    functionPrompts: jsonb("function_prompts").$type<FunctionPrompts>().notNull(),
    /** 建局时归一化的玩法规则快照；旧局为空，读取时回退默认。 */
    gameplayRules: jsonb("gameplay_rules").$type<GameplayRules>(),
    actions: jsonb("actions").$type<WorldActionKind[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("worlds_game_unique").on(table.gameId)],
);

export const stages = pgTable(
  "stages",
  {
    id: uuid("id").primaryKey(),
    /** 本局内唯一的舞台序号；未到访舞台以序号与展示占位出现。 */
    seq: integer("seq").notNull().default(0),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    /** 内容层的稳定 key；旧数据可能为空。 */
    key: text("key"),
    name: text("name").notNull(),
    profile: text("profile").notNull(),
    environment: text("environment").notNull(),
    /** 只存身份与文本；道具在 `stage_items`，靠 `zone_key` 挂回。 */
    zones: jsonb("zones")
      .$type<Pick<StageZoneState, "id" | "key" | "name" | "situation">[]>()
      .notNull()
      .default([]),
    /** 只存身份与文本；挂载道具在 `stage_items`，靠 `gate_key` 挂回。 */
    gates: jsonb("gates")
      .$type<Pick<StageGateState, "id" | "seq" | "key" | "name" | "situation">[]>()
      .notNull()
      .default([]),
    actions: jsonb("actions").$type<StageActionKind[]>().notNull().default([]),
    /** 这一场的开场简报；`environment` 里不写它们。 */
    openingBriefing: jsonb("opening_briefing")
      .$type<StageOpeningBriefingEntry[]>()
      .notNull()
      .default([]),
    /** 禁止 teleport 进出；普通 move 不受影响。 */
    teleportBlocked: boolean("teleport_blocked").notNull().default(false),
    ordinal: integer("ordinal").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stages_world_name_unique").on(table.worldId, table.name),
    uniqueIndex("stages_world_seq_unique").on(table.worldId, table.seq),
  ],
);

export const stagePassages = pgTable(
  "stage_passages",
  {
    id: uuid("id").primaryKey(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    fromStageId: uuid("from_stage_id")
      .notNull()
      .references(() => stages.id, { onDelete: "cascade" }),
    toStageId: uuid("to_stage_id")
      .notNull()
      .references(() => stages.id, { onDelete: "cascade" }),
    /** 起点舞台上的通路；内容层的通路 key，只由建局写入。 */
    fromGateKey: text("from_gate_key").notNull(),
    /** 终点舞台上的通路。 */
    toGateKey: text("to_gate_key").notNull(),
    /** from → to；none 表示这个方向不存在。 */
    forward: text("forward").$type<TraversalState>().notNull().default("open"),
    /** to → from；none 表示这个方向不存在。 */
    backward: text("backward").$type<TraversalState>().notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stage_passages_world_pair_unique").on(
      table.worldId,
      table.fromStageId,
      table.toStageId,
    ),
    check("stage_passages_forward_check", sql`${table.forward} in ('open', 'sealed', 'none')`),
    check("stage_passages_backward_check", sql`${table.backward} in ('open', 'sealed', 'none')`),
    check(
      "stage_passages_direction_check",
      sql`${table.forward} <> 'none' or ${table.backward} <> 'none'`,
    ),
  ],
);

export const actors = pgTable("actors", {
  id: uuid("id").primaryKey(),
  /** 本局内唯一的排序号；身份仍用 id。 */
  seq: integer("seq").notNull().default(0),
  stageId: uuid("stage_id")
    .notNull()
    .references(() => stages.id, { onDelete: "cascade" }),
  /** 内容层稳定 key；连接、知识等需要引用角色时用它，不再用展示名。 */
  key: text("key").notNull(),
  name: text("name").notNull(),
  profile: text("profile").notNull(),
  stats: jsonb("stats").$type<Stats>().notNull(),
  /** 当前生命；与 stats 分开存，扣血只写这一列。`hp === 0` 即死亡，没有单独的死亡状态。 */
  hp: integer("hp").notNull(),
  /** 认领并宣布的时刻；null 表示 `hp === 0` 但还没宣布。 */
  deathDeclaredAt: timestamp("death_declared_at", { withTimezone: true }),
  /** 内容指认的默认可控角色（建局时冻结）：建局时默认绑定给玩家端，并作为默认读取目标。 */
  isDefaultPlayerActor: boolean("is_default_player_actor").notNull().default(false),
  /** 对旁人隐匿：不进入 actor 名单与被动观察；仍由自己行动。 */
  concealed: boolean("concealed").notNull().default(false),
  equipment: jsonb("equipment").$type<EquipmentSlots>().notNull().default({}),
  /** 状态效果：静态属性调整与剩余时长；建局注入，运行时可被舞台施予或刷新时长。 */
  statusEffects: jsonb("status_effects").$type<StatusEffect[]>().notNull().default([]),
  /** 角色可以读取的受限知识标签；空数组 = 只读无门槛知识。 */
  knowledgeAccess: text("knowledge_access").array().notNull().default(sql`'{}'::text[]`),
  /** 回合固有与死亡动作；携带者（武器）授予的动作不入库。 */
  actions: jsonb("actions").$type<DeclaredActionKind[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** actor 去过哪些舞台；用于地图、已访问候选与查看，不参与普通 move 权限。 */
export const stageVisits = pgTable(
  "stage_visits",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => stages.id, { onDelete: "cascade" }),
    firstVisitedAt: timestamp("first_visited_at", { withTimezone: true }).notNull().defaultNow(),
    lastVisitedAt: timestamp("last_visited_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stage_visits_actor_stage_unique").on(table.actorId, table.stageId),
    index("stage_visits_game_actor_idx").on(table.gameId, table.actorId),
  ],
);

/**
 * 一个 actor 可被看见的「签名」（signature）。
 *
 * 签名是观察者识别的单位：`form` 是稳定的形态描述（`种族:描述`），`appearance` 是此刻
 * 合成的样子。换装、受伤、死亡只改 `appearance`；伪装 / 变身会开一条新签名并把旧的
 * `ended_at` 封上，所以认识旧签名的人看到新签名时认不出他。同一 actor 同时最多一条
 * `ended_at is null` 的签名。
 */
export const actorSignatures = pgTable(
  "actor_signatures",
  {
    id: uuid("id").primaryKey(),
    /** 本局内唯一的签名序号；观测者以它作为目标引用。 */
    seq: integer("seq").notNull().default(0),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    /** 稳定的形态描述，必须写成 `种族:描述`；换装不会改写它。 */
    form: text("form").notNull(),
    /** 签名退场时间；null 表示当前正在使用。 */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("actor_signatures_actor_idx").on(table.actorId),
    uniqueIndex("actor_signatures_current_unique")
      .on(table.actorId)
      .where(sql`${table.endedAt} is null`),
    check("actor_signatures_form_format", sql`${table.form} ~ '^[^:[\\]\\r\\n]+:\\S[^\\r\\n]*$'`),
  ],
);

/**
 * 外观渲染记录：每次成功生成外观都是一行不可变快照。
 *
 * `text` 是最终渲染值；`key` 标识锁定公式的输入，`input` 保存生成那一刻的输入快照。
 * 每个签名同时只有一条 `superseded_at is null` 的当前记录；历史行不覆盖、不删除。
 */
export const appearances = pgTable(
  "appearances",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    signatureId: uuid("signature_id")
      .notNull()
      .references(() => actorSignatures.id, { onDelete: "cascade" }),
    /** 最终渲染值；原 appearance 字符串。 */
    text: text("text").notNull(),
    /** 来源：seed（预编译）/ runtime（运行时 LLM）/ restore（从快照分叉时原样搬回）。 */
    source: text("source").notNull(),
    /**
     * 锁定公式的输入哈希：`f(stylePack, form, worn[], conditions)`。
     *
     * 同 key 即同一张快照，命中就不再推理；seed 行留空——作者写的快照不进公式。
     */
    key: text("key"),
    /** 生成那一刻的输入快照；结构见 `AppearanceInput`。 */
    input: jsonb("input").$type<AppearanceInput>().notNull(),
    /** 被后续渲染取代的时间；null 表示当前。 */
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("appearances_current_unique")
      .on(table.signatureId)
      .where(sql`${table.supersededAt} is null`),
    index("appearances_game_created_idx").on(table.gameId, table.createdAt),
    index("appearances_signature_created_idx").on(table.signatureId, table.createdAt),
    index("appearances_signature_key_idx").on(table.signatureId, table.key),
  ],
);

/**
 * 情景条件记录：一个 actor 非穿戴的可见状态，只有一段文字。
 *
 * 只由尸体收尾写下，外观与死亡计划都读它；活着的人没有这一行。它不存 hp 与状态效果的数值。
 * 与 `appearances` 同构：append-only，每个 actor 同时只有一条 `superseded_at is null`。
 */
export const actorConditions = pgTable(
  "actor_conditions",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    /** 那一段可见状态。 */
    text: text("text").notNull(),
    /** 来源：runtime（推理）/ restore（从快照分叉时原样搬回）。 */
    source: text("source").notNull(),
    /** 被后续条件取代的时间；null 表示当前。 */
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("actor_conditions_current_unique")
      .on(table.actorId)
      .where(sql`${table.supersededAt} is null`),
    index("actor_conditions_game_created_idx").on(table.gameId, table.createdAt),
  ],
);

/**
 * actor 对签名的当前称呼：观察者 × 签名 → 名字。
 *
 * 名字是观察者的认知，不要求等于 `actors.name`；同一个签名再次写入时直接覆盖当前名字。
 * 键是签名而不是 actor：伪装 / 变身会换签名，旧名字不会自动跟到新签名。
 */
export const actorSignatureNames = pgTable(
  "actor_signature_names",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    observerActorId: uuid("observer_actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    signatureId: uuid("signature_id")
      .notNull()
      .references(() => actorSignatures.id, { onDelete: "cascade" }),
    /** 观察者当前对这个签名的称呼；可以是真名、称号、误认的名字。 */
    name: text("name").notNull(),
    /** 观察者自己写的注释：靠什么把这个人对上号的；可为空串，改名时随称呼一起覆盖。 */
    note: text("note").notNull().default(""),
    /** `content`：开局既知；`self`：角色自己在回合里记下的。 */
    source: text("source").notNull().default("self"),
    /** 在哪里得知的；只用于审计。 */
    learnedStageId: uuid("learned_stage_id").references(() => stages.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("actor_signature_names_observer_signature_unique").on(
      table.observerActorId,
      table.signatureId,
    ),
    index("actor_signature_names_game_observer_idx").on(table.gameId, table.observerActorId),
  ],
);

/** 三张道具表共有的身份列。 */
const itemIdentityColumns = () => ({
  id: uuid("id").primaryKey(),
  /** 本局内唯一的实例序号。 */
  seq: integer("seq").notNull().default(0),
});

/** 三张道具表共有的内容列。 */
const itemContentColumns = () => ({
  name: text("name").notNull(),
  look: text("look").notNull(),
  description: text("description"),
  kind: text("kind").$type<ItemKind>().notNull(),
  /** 组成这件道具的道具树；无组合为空数组。 */
  components: jsonb("components").$type<Item[]>().notNull().default([]),
  count: integer("count").notNull().default(1),
  stats: jsonb("stats").$type<Stats>().notNull(),
  /** 道具授予的动作一次最多指向几个目标；目前只有武器会大于 1，其余恒为 1。 */
  maxTargets: integer("max_targets").notNull().default(1),
  affixes: jsonb("affixes").$type<AffixesByTriggerKind>().notNull().default({}),
  /** 道具的动作清单；只有穿戴中才会生效，目前只有武器会声明。 */
  actions: jsonb("actions").$type<CarriedActionKind[]>().notNull().default([]),
  /** 只有 accessory 会写 true：这件饰品是否让旁人被动感知。 */
  participatesInAppearance: boolean("participates_in_appearance").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 角色随身道具：`key` 是定义身份；同作用域同类的可堆叠道具合并为一行，其余每个实例各占一行。 */
export const actorItems = pgTable("actor_items", {
  ...itemIdentityColumns(),
  actorId: uuid("actor_id")
    .notNull()
    .references(() => actors.id, { onDelete: "cascade" }),
  key: text("key"),
  ...itemContentColumns(),
});

/** 尸体掉落道具：与 `actor_items` 同构；作用域是死亡后的 actor。 */
export const droppedItems = pgTable("dropped_items", {
  ...itemIdentityColumns(),
  actorId: uuid("actor_id")
    .notNull()
    .references(() => actors.id, { onDelete: "cascade" }),
  key: text("key"),
  ...itemContentColumns(),
});

/** 与 `actor_items` 同构；作用域是区域或通路；每行一件，容器可有任意多行。 */
export const stageItems = pgTable(
  "stage_items",
  {
    ...itemIdentityColumns(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => stages.id, { onDelete: "cascade" }),
    key: text("key"),
    /** 承载这件道具的区域；与 gate_key 二选一。 */
    zoneKey: text("zone_key"),
    /** 承载这件道具的通路；与 zone_key 二选一。 */
    gateKey: text("gate_key"),
    ...itemContentColumns(),
  },
  (table) => [
    check(
      "stage_items_scope_check",
      sql`(${table.zoneKey} is not null and ${table.gateKey} is null) or (${table.zoneKey} is null and ${table.gateKey} is not null)`,
    ),
  ],
);

export const gameMessages = pgTable(
  "game_messages",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    /** 落账时的回合时刻；写入方不用给，`appendPublicMessage` 自己读局上的那一刻。 */
    turnClock: integer("turn_clock").notNull(),
    kind: text("kind").notNull(),
    stageId: uuid("stage_id").references(() => stages.id, { onDelete: "set null" }),
    sourceActorId: uuid("source_actor_id").references(() => actors.id, {
      onDelete: "set null",
    }),
    targetActorId: uuid("target_actor_id").references(() => actors.id, {
      onDelete: "set null",
    }),
    /** 结构化附加参数：一层平铺的标量，形状按 `kind` 约定（见 `kernel/message-payload.ts`）。 */
    payload: jsonb("payload").$type<MessagePayload>().notNull().default(sql`'{}'::jsonb`),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("game_messages_game_sequence_unique").on(table.gameId, table.sequence)],
);

export const vectorDocuments = pgTable(
  "vector_documents",
  {
    id: uuid("id").primaryKey(),
    collection: text("collection").notNull(),
    source: text("source"),
    docType: text("doc_type"),
    title: text("title"),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    /** 读取该条所需标签；空数组 = 人人可知。 */
    access: text("access").array().notNull().default(sql`'{}'::text[]`),
    metadata: jsonb("metadata").$type<RagMetadata>().notNull().default({}),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    embeddingModel: text("embedding_model").notNull(),
    /** 词法特征总数，BM25 的文档长度。 */
    lexicalLength: integer("lexical_length").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("vector_documents_collection_hash_unique").on(table.collection, table.contentHash),
    index("vector_documents_collection_idx").on(table.collection),
    index("vector_documents_collection_model_idx").on(table.collection, table.embeddingModel),
    index("vector_documents_embedding_hnsw").using("hnsw", table.embedding.op("vector_cosine_ops")),
  ],
);

/** 词法倒排：每个文档的 term 词频，供 BM25 召回。 */
export const vectorDocumentTerms = pgTable(
  "vector_document_terms",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => vectorDocuments.id, { onDelete: "cascade" }),
    collection: text("collection").notNull(),
    term: text("term").notNull(),
    termFrequency: integer("term_frequency").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.documentId, table.term] }),
    index("vector_document_terms_collection_term_idx").on(table.collection, table.term),
  ],
);

export const actorControls = pgTable(
  "actor_controls",
  {
    actorId: uuid("actor_id")
      .primaryKey()
      .references(() => actors.id, { onDelete: "cascade" }),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => gamePlayers.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // 一个玩家在一局里只绑一位：绑新的就要放开旧的。没有行 = 引擎跑循环。
    uniqueIndex("actor_controls_player_unique").on(table.gameId, table.playerId),
  ],
);

/**
 * 行动轮：一个时刻的回合顺位 + 一份按敏捷排好的执行次序。
 *
 * 快照落库之后**永不更新**——"快照不回写" 由结构保证，不靠纪律。走得怎么样不存状态，
 * 全部由回合账折出。两种布局只差这份 `snapshot` 的形状：直线是一个数组，分车道是 stage → 数组。
 * 一局同时最多一条进行中（部分唯一索引兜住）；收轮是打标记，移除是删行。
 */
export const rounds = pgTable(
  "rounds",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** 与 payload 里的判别符同一份；留一列是为了能约束、也能只读这一列。 */
    layout: text("layout").$type<TurnOrderLayout>().notNull(),
    status: text("status").$type<RoundStatus>().notNull().default("active"),
    /** 布局判别符：直线是 `{ layout, slots }`，分车道是 `{ layout, lanes }`。 */
    snapshot: jsonb("snapshot").$type<TurnOrderSnapshot>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("rounds_game_active_unique")
      .on(table.gameId)
      .where(sql`${table.status} = 'active'`),
  ],
);

/**
 * 回合账：每落账一个回合记一行，只用来对账。
 *
 * 只追加，不参与回合决策，也不挡任何推进。名字与舞台 id 都照当时的写下来：账是历史，
 * 回合账挂在行动轮下：每落账一个回合记一行，不记第几回合。
 */
export const roundTurns = pgTable(
  "round_turns",
  {
    id: uuid("id").primaryKey(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => rounds.id, { onDelete: "cascade" }),
    /** 单调序号：行序不靠时间戳，同一毫秒里的两笔也分得清先后。 */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    kind: text("kind").$type<RoundTurnKind>().notNull(),
    subjectId: text("subject_id").notNull(),
    subjectName: text("subject_name").notNull(),
    /** 角色行记他落账时所在的舞台；舞台行是自己；world 行没有。不给外键。 */
    stageId: uuid("stage_id"),
    /** 落账后的回合时刻。 */
    turnClock: integer("turn_clock").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("round_turns_round_seq_idx").on(table.roundId, table.seq)],
);

export const turnPlans = pgTable(
  "turn_plans",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    kind: text("kind").$type<TurnPlanKind>().notNull(),
    subjectId: uuid("subject_id").notNull(),
    subjectName: text("subject_name").notNull(),
    status: text("status").$type<TurnPlanStatus>().notNull(),
    plan: jsonb("plan").$type<TurnPlanPayload>(),
    meta: jsonb("meta").$type<TurnPlanMeta>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("turn_plans_game_idx").on(table.gameId)],
);

/**
 * 尸体任务：一次死亡一条，记录触发它的动作与收尾进度。
 *
 * 死亡本身仍是 `actors.hp <= 0`；`actors.death_declared_at` 表示已宣布。
 * `status` 只表达收尾进度（待收尾 / 终态），执行状态归 `jobs`。
 */
export const corpseTasks = pgTable(
  "corpse_tasks",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    actorName: text("actor_name").notNull(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => stages.id, { onDelete: "cascade" }),
    /** 触发这次死亡的 actor；脱离行动轮的死亡为 null。 */
    triggerActorId: uuid("trigger_actor_id").references(() => actors.id, { onDelete: "set null" }),
    triggerActorName: text("trigger_actor_name"),
    triggerRoundId: uuid("trigger_round_id").references(() => rounds.id, {
      onDelete: "set null",
    }),

    /** 触发回合里的动作顺序，用于同一击杀者造成多个死亡时排序。 */
    triggerActionIndex: integer("trigger_action_index"),
    /** 致死动作种类；情景条件按它还原死因，作业路径也读它。 */
    cause: text("cause"),
    status: text("status").$type<CorpseTaskStatus>().notNull().default("pending"),
    /** 掉落写进掉落道具的时刻；与材料同一次事务。 */
    droppedAt: timestamp("dropped_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("corpse_tasks_game_status_idx").on(table.gameId, table.status),
    /** 同一 actor 同时只有一条待收尾的任务；done / failed 留给历史。 */
    uniqueIndex("corpse_tasks_pending_actor_unique")
      .on(table.gameId, table.actorId)
      .where(sql`${table.status} = 'pending'`),
  ],
);

/**
 * 玩家对话黑名单/审计记录。
 *
 * 只记录被拒绝的玩家对话（内容违规或审核不可用），允许的对话不落库。
 * `content` 保留原文，供人工复核；`failure_kind` 区分内容违规与审核失败。
 */
export const dialogueBlocks = pgTable(
  "dialogue_blocks",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => gamePlayers.id, { onDelete: "cascade" }),
    actionKind: text("action_kind").$type<DialogueActionKind>().notNull(),
    targetActorId: uuid("target_actor_id").references(() => actors.id, { onDelete: "set null" }),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    categories: jsonb("categories").$type<DialogueCategory[]>().notNull().default([]),
    reason: text("reason").notNull(),
    failureKind: text("failure_kind"),
    model: text("model"),
    latencyMs: integer("latency_ms").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("dialogue_blocks_game_created_idx").on(table.gameId, table.createdAt),
    index("dialogue_blocks_game_hash_idx").on(table.gameId, table.contentHash),
  ],
);

export const agentMemories = pgTable(
  "agent_memories",
  {
    id: uuid("id").primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** 记忆主体的类型与 id：world / stage / actor。 */
    ownerType: text("owner_type").notNull().default("actor"),
    ownerId: uuid("owner_id").notNull(),
    name: text("name").notNull(),
    contextUsageRatio: real("context_usage_ratio").notNull().default(0),
    /**
     * 已经写过的开场注入类别（`MEMORY_KINDS` 里的 `*Opening*`）。
     *
     * 开场注入的消息和普通消息一样会被压缩吃掉；「开场发生过」却是记忆主体的事实，
     * 不能跟着消息消失——否则压缩之后会再开场一次。它存在行上，所以吃不掉。
     */
    openingKinds: text("opening_kinds").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("agent_memories_game_owner_unique").on(
      table.gameId,
      table.ownerType,
      table.ownerId,
    ),
  ],
);

export const agentMemoryMessages = pgTable(
  "agent_memory_messages",
  {
    id: uuid("id").primaryKey(),
    memoryId: uuid("memory_id")
      .notNull()
      .references(() => agentMemories.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    type: text("type").notNull(),
    content: text("content").notNull(),
    toolCalls: jsonb("tool_calls").$type<JsonValue>(),
    toolCallId: text("tool_call_id"),
    metadata: jsonb("metadata").$type<JsonValue>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("agent_memory_messages_memory_sequence_unique").on(table.memoryId, table.sequence),
  ],
);

/**
 * 持久作业队列。一行作业同时承载 payload、状态、最后一次错误与结果，
 * 不再像旧系统那样额外维护 task_errors 表。
 *
 * `serialization_key` 的 partial unique index 保证同一 queue + key 最多一个
 * pending / running 作业；终态行不占用键，因此可以继续入队。
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    queue: text("queue").notNull().default("default"),
    /** 作业属于哪一局：按局查、流式筛选与孤儿判定都走它；非局内作业为空。 */
    gameId: uuid("game_id"),
    payload: jsonb("payload").$type<JsonValue>().notNull(),
    status: text("status").$type<JobStatus>().notNull().default("pending"),
    serializationKey: text("serialization_key"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(1),
    error: text("error"),
    /** 机器可读的失败码：job handler 抛出的业务错误白名单（如 `invalid_state`）。 */
    errorCode: text("error_code"),
    /**
     * 执行中的阶段标记，只放「这一步在做什么」，不放世界状态。
     *
     * 一行作业仍是唯一真相：进度是它的一次 UPDATE，因此推送与重查天然一致。
     */
    progress: jsonb("progress").$type<{ step: string; detail?: string }>(),
    /** 取消请求：写库是因为 worker 可能在另一个进程，它每秒一次批量读回手上所有作业。 */
    cancelRequested: boolean("cancel_requested").notNull().default(false),
    result: jsonb("result").$type<JsonValue>(),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    lockedBy: text("locked_by"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("jobs_claim_idx").on(table.queue, table.status, table.runAt, table.createdAt),
    index("jobs_status_created_idx").on(table.status, table.createdAt),
    /** 按终态时长清理（`jobs:prune`）：终态行都带 `finished_at`。 */
    index("jobs_status_finished_idx").on(table.status, table.finishedAt),
    index("jobs_kind_idx").on(table.kind),
    index("jobs_game_updated_idx").on(table.gameId, table.updatedAt),
    uniqueIndex("jobs_active_serialization_unique")
      .on(table.queue, table.serializationKey)
      .where(
        sql`${table.serializationKey} is not null and ${table.status} in ('pending', 'running')`,
      ),
  ],
);

/** UNLOGGED 临时 KV：跨进程共享的可丢状态，不进快照与恢复；key 带命名空间，value 为 JSON。 */
export const tempKvEntries = pgTable(
  "temp_kv_entries",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").$type<JsonValue>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("temp_kv_entries_expires_at_idx").on(table.expiresAt)],
);

export const schema = {
  appMeta,
  users,
  games,
  gamePlayers,
  worlds,
  stages,
  stagePassages,
  actors,
  stageVisits,
  actorSignatures,
  actorSignatureNames,
  actorItems,
  droppedItems,
  stageItems,
  gameMessages,
  vectorDocuments,
  vectorDocumentTerms,
  actorControls,
  dialogueBlocks,
  agentMemories,
  agentMemoryMessages,
  rounds,
  roundTurns,
  turnPlans,
  corpseTasks,
  jobs,
  tempKvEntries,
};
