/**
 * 从快照读档：源局自动放弃隐藏，另建一局可继续推进的游戏。
 *
 * 还原世界状态、事件流、记忆、行动顺位与回合账、角色控制绑定；作业不还原。
 * 旧快照缺顺位或绑定 parts 时按原口径：无顺位、绑回默认可控角色。
 */

import { randomUUID } from "node:crypto";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { toStats } from "@ai-trpg/engine/stats";
import { statsSchema } from "@ai-trpg/engine/stats/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/pool";
import {
  actionOrders,
  actionOrderTurns,
  actorControls,
  actorItems,
  actors,
  agentMemories,
  agentMemoryMessages,
  dropBagItems,
  gameMessages,
  gamePlayers,
  games,
  stageItems,
  stagePassages,
  stages,
  stageVisits,
  users,
  worlds,
} from "../db/schema";
import { type JsonValue, listSnapshots, loadSnapshot, type Snapshot } from "../debug/snapshot";
import { resolveSlug } from "../game/create-game/slug";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import type { ActionOrderSnapshot } from "../game/kernel/action-order";
import type {
  CarriedActionKind,
  DeclaredActionKind,
  StageActionKind,
} from "../game/kernel/actor-action";
import type { StageOpeningBriefingEntry } from "../game/kernel/actor-state";
import type { AffixesByTriggerKind } from "../game/kernel/affixes";
import type { GameStatus } from "../game/kernel/game-state";
import { type EquipmentSlots, ITEM_KINDS } from "../game/kernel/item-kinds";
import type { MessagePayload } from "../game/kernel/message-payload";
import type { WorldActionKind } from "../game/kernel/plan/world";
import type { StatusEffect } from "../game/kernel/status-effects";
import type { FunctionPrompts } from "../game/kernel/world-function";
import type { AgentMemoryState } from "../game/memory/types";
import { bindActorControl } from "../game/persistence/actor-controls";
import { recordAppearance } from "../game/persistence/appearances";
import { recordConditions } from "../game/persistence/conditions";
import { abandonGameRow, bumpGameVersion } from "../game/persistence/games";
import { itemColumnValues } from "../game/persistence/item-values";
import { upsertSignatureName } from "../game/persistence/signature-names";
import { insertSignature } from "../game/persistence/signatures";
import { JobStore } from "../jobs/store";
import { ACTIVE_JOB_STATUSES } from "../jobs/types";
import { debugFileScope } from "./debug-files";

/**
 * 快照的读取口径：id、归属与判别字段逐项校验；行内的 JSON 叶子（属性、词缀、
 * 效果、规则、参数）按列类型原样搬回，不再二次校验。
 */
const uuid = z.uuid();
const moment = z.iso.datetime();
const jsonObject = z.record(z.string(), z.unknown());

const itemSchema = z.object({
  id: uuid,
  seq: z.number().int().nonnegative(),
  key: z.string().min(1),
  name: z.string().min(1),
  look: z.string().min(1),
  description: z.string().optional(),
  kind: z.enum(ITEM_KINDS),
  source: z.string().nullable().optional(),
  count: z.number().int(),
  stats: statsSchema,
  maxTargets: z.number().int().positive(),
  affixes: jsonObject,
  actions: z.array(z.string()),
  participatesInAppearance: z.boolean().optional(),
});

const zoneSchema = z.object({
  id: uuid,
  key: z.string().min(1),
  name: z.string().min(1),
  situation: z.string().optional(),
  items: z.array(itemSchema),
  scenery: itemSchema.optional(),
});

const gateSchema = z.object({
  id: uuid,
  seq: z.number().int().nonnegative(),
  key: z.string().min(1),
  name: z.string().min(1),
  situation: z.string().optional(),
  scenery: itemSchema.optional(),
});

const actorSchema = z.object({
  id: uuid,
  seq: z.number().int().nonnegative(),
  key: z.string().min(1),
  name: z.string().min(1),
  profile: z.string(),
  appearance: z.object({ id: uuid, text: z.string() }),
  /** 活着的人没有这一行。 */
  conditions: z.object({ id: uuid, text: z.string().min(1) }).nullable(),
  signature: z.object({
    id: uuid,
    seq: z.number().int().nonnegative(),
    form: z.string().min(1),
  }),
  stats: statsSchema,
  hp: z.number().int(),
  concealed: z.boolean(),
  isDefaultPlayerActor: z.boolean(),
  equipment: z.record(z.string(), z.number().int().positive()),
  statusEffects: z.array(jsonObject),
  knowledgeAccess: z.array(z.string()),
  items: z.array(itemSchema),
  dropBagItems: z.array(itemSchema).default([]),
  actions: z.array(z.string()),
});

const stageSchema = z.object({
  id: uuid,
  seq: z.number().int().nonnegative(),
  key: z.string().min(1),
  name: z.string().min(1),
  profile: z.string(),
  environment: z.string(),
  zones: z.array(zoneSchema),
  gates: z.array(gateSchema),
  openingBriefing: z.array(jsonObject),
  ordinal: z.number().int(),
  teleportBlocked: z.boolean(),
  actors: z.array(actorSchema),
  actions: z.array(z.string()),
});

const passageSchema = z.object({
  id: uuid,
  fromStageId: uuid,
  toStageId: uuid,
  fromGateKey: z.string().min(1),
  toGateKey: z.string().min(1),
  forward: z.enum(["open", "sealed", "none"]),
  backward: z.enum(["open", "sealed", "none"]),
});

const messageSchema = z.object({
  id: uuid,
  sequence: z.number().int().nonnegative(),
  clock: z.number().int().nonnegative(),
  kind: z.string().min(1),
  stageId: uuid.nullable(),
  sourceActorId: uuid.nullable(),
  targetActorId: uuid.nullable(),
  payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  content: z.string(),
  createdAt: moment,
});

const stateSchema = z.object({
  game: z.object({
    id: uuid,
    name: z.string().min(1),
    slug: z.string().min(1),
    status: z.enum(["active", "closed"]),
    contentVersion: z.string().min(1),
    version: z.number().int().nonnegative(),
    clock: z.number().int().nonnegative(),
    createdAt: moment,
    updatedAt: moment,
  }),
  player: z.object({
    id: uuid,
    userId: uuid,
  }),
  world: z.object({
    id: uuid,
    seq: z.number().int().nonnegative(),
    name: z.string().min(1),
    key: z.string().min(1),
    profile: z.string(),
    campaignSetting: z.string(),
    globalRules: z.string(),
    functionPrompts: z.record(z.string(), z.string()),
    gameplayRules: jsonObject,
    actions: z.array(z.string()),
    stages: z.array(stageSchema),
    passages: z.array(passageSchema),
  }),
  signatureNames: z.array(
    z.object({
      observerActorId: uuid,
      signatureId: uuid,
      name: z.string().min(1),
      source: z.enum(["content", "self"]),
      learnedStageId: uuid.nullable(),
    }),
  ),
  visits: z.array(
    z.object({
      actorId: uuid,
      stageId: uuid,
      firstVisitedAt: moment,
      lastVisitedAt: moment,
    }),
  ),
  messages: z.array(messageSchema),
});

type SnapshotState = z.infer<typeof stateSchema>;
type SnapshotItem = z.infer<typeof itemSchema>;

const actionOrderSlotSchema = z.object({
  actorId: uuid,
  actorName: z.string().min(1),
  stats: statsSchema,
});

const actionOrderSnapshotSchema = z.discriminatedUnion("strategy", [
  z.object({
    strategy: z.literal("line"),
    slots: z.array(actionOrderSlotSchema),
  }),
  z.object({
    strategy: z.literal("lanes"),
    lanes: z.array(
      z.object({
        stageId: uuid,
        stageName: z.string().min(1),
        slots: z.array(actionOrderSlotSchema),
      }),
    ),
  }),
]);

const actionOrderTurnSchema = z.object({
  kind: z.enum(["actor", "pass", "stage", "world"]),
  subjectId: z.string().min(1),
  subjectName: z.string().min(1),
  stageId: uuid.nullable(),
  clock: z.number().int().nonnegative(),
  at: moment,
});

const actionOrderSchema = z.object({
  status: z.enum(["active", "completed"]),
  snapshot: actionOrderSnapshotSchema,
  createdAt: moment,
  completedAt: moment.nullable(),
  turns: z.array(actionOrderTurnSchema),
});

const actionOrdersPartSchema = z.object({ orders: z.array(actionOrderSchema) });

const actorControlSchema = z.object({
  actorId: uuid,
  createdAt: moment,
  updatedAt: moment,
});

const actorControlsPartSchema = z.object({ controls: z.array(actorControlSchema) });

type SnapshotActionOrder = z.infer<typeof actionOrderSchema>;
type SnapshotActorControl = z.infer<typeof actorControlSchema>;

const memorySchema = z.object({
  id: z.string().min(1),
  ownerType: z.enum(["actor", "stage", "world"]),
  ownerId: uuid,
  name: z.string().min(1),
  contextUsageRatio: z.number(),
  /** 旧快照没有这一项：缺省按「开场还没写过」处理，与压缩前的行为一致。 */
  openingKinds: z.array(z.string()).optional(),
  messages: z.array(
    z.object({
      sequence: z.number().int().nonnegative(),
      type: z.enum(["system", "human", "ai", "tool"]),
      content: z.string(),
      toolCallId: z.string().nullish(),
      toolCalls: z.unknown().optional(),
      metadata: z.unknown().optional(),
      createdAt: moment,
    }),
  ),
});

export type RestoreSnapshotInput = {
  /** 新局的局主用户名；缺省沿用快照里的局主。 */
  username?: string;
  /** 新局名；缺省沿用快照里的局名。 */
  name?: string;
  /** 新局 slug；缺省由局名与 gameId 派生。 */
  slug?: string;
};

export type RestoreSnapshotOptions = {
  /** 快照根目录；缺省与 `snapshot` 命令同一口径。 */
  root?: string;
  now?: Date;
};

export type RestoreSnapshotResult = {
  from: {
    /** 源局 slug。 */
    game: string;
    snapshotId: string;
    /** 源局 id；手工建的快照可能没有。 */
    gameId: string | null;
    contentVersion: string | null;
    createdAt: string;
  };
  path: string;
  game: {
    id: string;
    slug: string;
    name: string;
    status: GameStatus;
    contentVersion: string;
    clock: number;
    createdAt: string;
    updatedAt: string;
  };
};

/** 新局按快照换全部实体 id，事件流里的实体引用跟着换。 */
export async function restoreSnapshotOp(
  db: Database,
  gameRef: string,
  snapshotId: string,
  input: RestoreSnapshotInput = {},
  options: RestoreSnapshotOptions = {},
): Promise<RestoreSnapshotResult> {
  const scope = await debugFileScope(db, gameRef);
  const listed = await listSnapshots({
    user: scope.username,
    game: scope.slug,
    ...(options.root === undefined ? {} : { root: options.root }),
  });
  const found = listed.find((row) => row.manifest.snapshotId === snapshotId);
  if (found === undefined) {
    throw new GameError("not_found", `快照不存在: ${snapshotId}`);
  }

  const snapshot = await loadSnapshot(found.path);
  const state = parseState(snapshot);
  const memories = parseMemories(snapshot);
  const snapshotOrders = parseActionOrders(snapshot);
  const snapshotControls = parseActorControls(snapshot);
  const now = options.now ?? new Date();

  const activeJob = (
    await new JobStore(db).list({
      gameId: scope.gameId,
      statuses: ACTIVE_JOB_STATUSES,
      limit: 1,
    })
  )[0];
  if (activeJob !== undefined) {
    throw new GameError(
      "invalid_state",
      `这一局还有活跃作业在跑（${activeJob.kind}），等终态或用 job-cancel 收尾后再读档`,
    );
  }

  const username = input.username ?? scope.username;
  const [owner] = await db.select().from(users).where(eq(users.username, username)).limit(1);
  if (owner === undefined) {
    throw new GameError("not_found", `用户不存在: ${username}`);
  }

  const gameId = randomUUID();
  const gameName = input.name?.trim() || state.game.name;
  const slug = resolveSlug(
    { ...(input.slug === undefined ? {} : { slug: input.slug }) },
    gameId,
    gameName,
  );
  const [clash] = await db
    .select({ id: games.id })
    .from(games)
    .where(and(eq(games.ownerId, owner.id), eq(games.slug, slug)))
    .limit(1);
  if (clash !== undefined) {
    throw new GameError("invalid_action", `slug 已被占用: ${slug}`);
  }

  // 先配齐新旧 id 映射再写行：事件流重写只能查表，不能顺手造 id。
  const ids = new Map<string, string>();
  registerIds(state, ids);
  const remap = (old: string): string => {
    const mapped = ids.get(old);
    if (mapped === undefined) {
      throw new GameError("invalid_state", `快照引用了不在快照里的实体: ${old}`);
    }
    return mapped;
  };

  await db.transaction(async (tx) => {
    if (await abandonGameRow(tx, scope.gameId, now)) {
      await bumpGameVersion(tx, scope.gameId, now);
    }
    const playerId = randomUUID();
    await tx.insert(games).values({
      id: gameId,
      ownerId: owner.id,
      slug,
      name: gameName,
      status: "active",
      contentVersion: state.game.contentVersion,
      version: state.game.version,
      clock: state.game.clock,
      entitySeq: highestEntitySeq(state),
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(gamePlayers).values({
      id: playerId,
      gameId,
      userId: owner.id,
    });

    const worldId = remap(state.world.id);
    await tx.insert(worlds).values({
      id: worldId,
      seq: state.world.seq,
      gameId,
      name: state.world.name,
      key: state.world.key,
      profile: state.world.profile,
      campaignSetting: state.world.campaignSetting,
      globalRules: state.world.globalRules,
      functionPrompts: state.world.functionPrompts as unknown as FunctionPrompts,
      gameplayRules: state.world.gameplayRules as unknown as GameplayRules,
      actions: state.world.actions as unknown as WorldActionKind[],
    });

    for (const stage of state.world.stages) {
      await tx.insert(stages).values({
        id: remap(stage.id),
        seq: stage.seq,
        worldId,
        key: stage.key,
        name: stage.name,
        profile: stage.profile,
        environment: stage.environment,
        zones: stage.zones.map(({ id, key, name, situation }) => ({
          id: remap(id),
          key,
          name,
          ...(situation === undefined ? {} : { situation }),
        })),
        gates: stage.gates.map(({ id, seq, key, name, situation }) => ({
          id: remap(id),
          seq,
          key,
          name,
          ...(situation === undefined ? {} : { situation }),
        })),
        actions: stage.actions as unknown as StageActionKind[],
        openingBriefing: stage.openingBriefing as unknown as StageOpeningBriefingEntry[],
        teleportBlocked: stage.teleportBlocked,
        ordinal: stage.ordinal,
      });
    }

    for (const passage of state.world.passages) {
      await tx.insert(stagePassages).values({
        id: randomUUID(),
        worldId,
        fromStageId: remap(passage.fromStageId),
        toStageId: remap(passage.toStageId),
        fromGateKey: passage.fromGateKey,
        toGateKey: passage.toGateKey,
        forward: passage.forward,
        backward: passage.backward,
      });
    }

    for (const stage of state.world.stages) {
      for (const actor of stage.actors) {
        const actorId = remap(actor.id);
        await tx.insert(actors).values({
          id: actorId,
          seq: actor.seq,
          stageId: remap(stage.id),
          key: actor.key,
          name: actor.name,
          profile: actor.profile,
          stats: toStats(actor.stats),
          hp: actor.hp,
          // 尸体在快照里已收过尾：不标这一位，分叉局会再演一遍。
          deathDeclaredAt: actor.hp > 0 ? null : now,
          isDefaultPlayerActor: actor.isDefaultPlayerActor,
          concealed: actor.concealed,
          equipment: actor.equipment as EquipmentSlots,
          statusEffects: actor.statusEffects as unknown as StatusEffect[],
          knowledgeAccess: actor.knowledgeAccess,
          actions: actor.actions as unknown as DeclaredActionKind[],
          createdAt: now,
          updatedAt: now,
        });

        await insertSignature(tx, {
          id: remap(actor.signature.id),
          seq: actor.signature.seq,
          actorId,
          form: actor.signature.form,
        });
        // 外观原样搬回，不重算：重算会改掉快照那一刻的样子。
        await recordAppearance(tx, {
          gameId,
          actorId,
          signatureId: remap(actor.signature.id),
          text: actor.appearance.text,
          input: {
            source: "restore",
            snapshotId: found.manifest.snapshotId,
            sourceGameId: state.game.id,
            contentVersion: state.game.contentVersion,
          },
          now,
        });
        // 条件原样搬回；活着的人没有这一行。
        if (actor.conditions !== null) {
          await recordConditions(tx, {
            gameId,
            actorId,
            text: actor.conditions.text,
            source: "restore",
            now,
          });
        }

        for (const item of actor.items) {
          await tx
            .insert(actorItems)
            .values({ ...snapshotItemValues(item), id: remap(item.id), actorId });
        }
        for (const item of actor.dropBagItems) {
          await tx.insert(dropBagItems).values({
            ...snapshotItemValues(item),
            id: remap(item.id),
            actorId,
          });
        }
      }
    }

    for (const stage of state.world.stages) {
      for (const zone of stage.zones) {
        for (const item of zone.items) {
          await tx.insert(stageItems).values({
            ...snapshotItemValues(item),
            id: remap(item.id),
            stageId: remap(stage.id),
            zoneKey: zone.key,
            gateKey: null,
          });
        }
        if (zone.scenery !== undefined) {
          await tx.insert(stageItems).values({
            ...snapshotItemValues(zone.scenery),
            id: remap(zone.scenery.id),
            stageId: remap(stage.id),
            zoneKey: zone.key,
            gateKey: null,
          });
        }
      }
      for (const gate of stage.gates) {
        if (gate.scenery === undefined) {
          continue;
        }
        await tx.insert(stageItems).values({
          ...snapshotItemValues(gate.scenery),
          id: remap(gate.scenery.id),
          stageId: remap(stage.id),
          zoneKey: null,
          gateKey: gate.key,
        });
      }
    }

    for (const entry of state.signatureNames) {
      await upsertSignatureName(
        tx,
        {
          gameId,
          observerActorId: remap(entry.observerActorId),
          signatureId: remap(entry.signatureId),
          name: entry.name,
          source: entry.source,
          learnedStageId: entry.learnedStageId === null ? null : remap(entry.learnedStageId),
        },
        now,
      );
    }

    for (const visit of state.visits) {
      await tx.insert(stageVisits).values({
        id: randomUUID(),
        gameId,
        actorId: remap(visit.actorId),
        stageId: remap(visit.stageId),
        // 到访顺序由时间戳决定，原样搬回。
        firstVisitedAt: new Date(visit.firstVisitedAt),
        lastVisitedAt: new Date(visit.lastVisitedAt),
      });
    }

    const messageRows = state.messages.map((message) => ({
      id: randomUUID(),
      gameId,
      sequence: message.sequence,
      clock: message.clock,
      kind: message.kind,
      stageId: message.stageId === null ? null : remap(message.stageId),
      sourceActorId: message.sourceActorId === null ? null : remap(message.sourceActorId),
      targetActorId: message.targetActorId === null ? null : remap(message.targetActorId),
      payload: remapPayload(message.payload, ids),
      content: message.content,
      createdAt: new Date(message.createdAt),
    }));
    for (const chunk of chunked(messageRows, 200)) {
      await tx.insert(gameMessages).values(chunk);
    }

    for (const memory of memories) {
      const memoryId = randomUUID();
      await tx.insert(agentMemories).values({
        id: memoryId,
        gameId,
        ownerType: memory.ownerType,
        ownerId: remap(memory.ownerId),
        name: memory.name,
        contextUsageRatio: memory.contextUsageRatio,
        openingKinds: memory.openingKinds ?? [],
        createdAt: now,
        updatedAt: now,
      });
      const rows = memory.messages.map((message) => ({
        id: randomUUID(),
        memoryId,
        sequence: message.sequence,
        type: message.type,
        content: message.content,
        toolCallId: message.toolCallId ?? null,
        toolCalls: (message.toolCalls ?? null) as JsonValue | null,
        metadata: (message.metadata ?? null) as JsonValue | null,
        createdAt: new Date(message.createdAt),
      }));
      for (const chunk of chunked(rows, 200)) {
        await tx.insert(agentMemoryMessages).values(chunk);
      }
    }

    for (const order of snapshotOrders) {
      const orderId = randomUUID();
      await tx.insert(actionOrders).values({
        id: orderId,
        gameId,
        strategy: order.snapshot.strategy,
        status: order.status,
        snapshot: remapActionOrderSnapshot(order.snapshot, remap),
        createdAt: new Date(order.createdAt),
        completedAt: order.completedAt === null ? null : new Date(order.completedAt),
      });
      const turnRows = order.turns.map((turn) => ({
        id: randomUUID(),
        orderId,
        kind: turn.kind,
        subjectId: turn.kind === "world" ? turn.subjectId : remap(turn.subjectId),
        subjectName: turn.subjectName,
        stageId: turn.stageId === null ? null : remap(turn.stageId),
        clock: turn.clock,
        at: new Date(turn.at),
      }));
      for (const chunk of chunked(turnRows, 200)) {
        await tx.insert(actionOrderTurns).values(chunk);
      }
    }

    if (snapshotControls === null) {
      // 旧快照没有绑定：按建局口径绑回默认可控角色。
      const defaultActor = allActors(state).find((actor) => actor.isDefaultPlayerActor);
      if (defaultActor !== undefined) {
        await bindActorControl(tx, {
          gameId,
          playerId,
          actorId: remap(defaultActor.id),
          name: defaultActor.name,
        });
      }
    } else {
      for (const control of snapshotControls) {
        await tx.insert(actorControls).values({
          actorId: remap(control.actorId),
          gameId,
          playerId,
          createdAt: new Date(control.createdAt),
          updatedAt: new Date(control.updatedAt),
        });
      }
    }
  });

  const restored = await getGameStateSlice(db, gameId);
  return {
    from: {
      game: scope.slug,
      snapshotId: found.manifest.snapshotId,
      gameId: found.manifest.gameId ?? null,
      contentVersion: found.manifest.contentVersion ?? null,
      createdAt: found.manifest.createdAt,
    },
    path: found.path,
    game: restored.game,
  };
}

function parseState(snapshot: Snapshot): SnapshotState {
  const parsed = stateSchema.safeParse(snapshot.world);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where =
      first === undefined ? "" : `（${first.path.join(".") || "根"}：${first.message}）`;
    throw new GameError("invalid_state", `快照状态不合法，无法分叉${where}`);
  }
  if (parsed.data.world.stages.length === 0) {
    throw new GameError("invalid_state", "快照里没有舞台，无法分叉");
  }
  return parsed.data;
}

/**
 * 记忆是分叉的必要条件：缺了它重建的局跑不了回合（agent 没有 system prompt），
 * 所以直接拒绝，而不是造一局第一回合就崩的游戏。
 */
function parseMemories(snapshot: Snapshot): AgentMemoryState[] {
  const entries = Object.entries(snapshot.parts).filter(
    ([path]) =>
      path.startsWith("memories/") && path.endsWith(".json") && !path.endsWith(".meta.json"),
  );
  if (entries.length === 0) {
    throw new GameError(
      "invalid_state",
      "快照不含记忆（memories/），无法分叉；请用 snapshot 命令生成的数据库快照",
    );
  }
  return entries.map(([path, value]) => {
    const parsed = memorySchema.safeParse(value);
    if (!parsed.success) {
      throw new GameError("invalid_state", `快照里的记忆不合法: ${path}`);
    }
    return {
      ...parsed.data,
      openingKinds: parsed.data.openingKinds ?? [],
      messages: parsed.data.messages.map((message) => ({
        ...message,
        toolCallId: message.toolCallId ?? undefined,
      })),
    };
  });
}

function parseFailure(prefix: string, error: z.ZodError): string {
  const first = error.issues[0];
  const where = first === undefined ? "" : `（${first.path.join(".") || "根"}：${first.message}）`;
  return `${prefix}${where}`;
}

/** 缺这份 part 时视为无顺位（旧快照兼容）。 */
function parseActionOrders(snapshot: Snapshot): SnapshotActionOrder[] {
  const raw = snapshot.parts["action-orders.json"];
  if (raw === undefined) {
    return [];
  }
  const parsed = actionOrdersPartSchema.safeParse(raw);
  if (!parsed.success) {
    throw new GameError("invalid_state", parseFailure("快照里的行动顺位不合法", parsed.error));
  }
  return parsed.data.orders;
}

/** 缺这份 part 时返回 null，恢复时绑回默认可控角色（旧快照兼容）。 */
function parseActorControls(snapshot: Snapshot): SnapshotActorControl[] | null {
  const raw = snapshot.parts["actor-controls.json"];
  if (raw === undefined) {
    return null;
  }
  const parsed = actorControlsPartSchema.safeParse(raw);
  if (!parsed.success) {
    throw new GameError("invalid_state", parseFailure("快照里的角色控制绑定不合法", parsed.error));
  }
  return parsed.data.controls;
}

function remapActionOrderSnapshot(
  snapshot: SnapshotActionOrder["snapshot"],
  remap: (old: string) => string,
): ActionOrderSnapshot {
  if (snapshot.strategy === "line") {
    return {
      strategy: "line",
      slots: snapshot.slots.map((slot) => ({
        actorId: remap(slot.actorId),
        actorName: slot.actorName,
        stats: slot.stats,
      })),
    } as ActionOrderSnapshot;
  }
  return {
    strategy: "lanes",
    lanes: snapshot.lanes.map((lane) => ({
      stageId: remap(lane.stageId),
      stageName: lane.stageName,
      slots: lane.slots.map((slot) => ({
        actorId: remap(slot.actorId),
        actorName: slot.actorName,
        stats: slot.stats,
      })),
    })),
  } as ActionOrderSnapshot;
}

/** 分叉不沿用任何 id：两局的实体引用不能混。 */
function registerIds(state: SnapshotState, ids: Map<string, string>): void {
  const register = (old: string): void => {
    if (!ids.has(old)) {
      ids.set(old, randomUUID());
    }
  };
  register(state.game.id);
  register(state.world.id);
  for (const stage of state.world.stages) {
    register(stage.id);
    for (const zone of stage.zones) {
      register(zone.id);
      for (const item of zone.items) {
        register(item.id);
      }
      if (zone.scenery !== undefined) {
        register(zone.scenery.id);
      }
    }
    for (const gate of stage.gates) {
      register(gate.id);
      if (gate.scenery !== undefined) {
        register(gate.scenery.id);
      }
    }
    for (const actor of stage.actors) {
      register(actor.id);
      register(actor.signature.id);
      for (const item of actor.items) {
        register(item.id);
      }
      for (const item of actor.dropBagItems) {
        register(item.id);
      }
    }
  }
}

/** 投影里没有 entitySeq；取现有序号的最大值继续发号。 */
function highestEntitySeq(state: SnapshotState): number {
  let highest = state.world.seq;
  for (const stage of state.world.stages) {
    highest = Math.max(highest, stage.seq);
    for (const zone of stage.zones) {
      for (const item of zone.items) {
        highest = Math.max(highest, item.seq);
      }
      if (zone.scenery !== undefined) {
        highest = Math.max(highest, zone.scenery.seq);
      }
    }
    for (const gate of stage.gates) {
      highest = Math.max(highest, gate.seq);
      if (gate.scenery !== undefined) {
        highest = Math.max(highest, gate.scenery.seq);
      }
    }
    for (const actor of stage.actors) {
      highest = Math.max(highest, actor.seq, actor.signature.seq);
      for (const item of actor.items) {
        highest = Math.max(highest, item.seq);
      }
      for (const item of actor.dropBagItems) {
        highest = Math.max(highest, item.seq);
      }
    }
  }
  return highest;
}

function allActors(state: SnapshotState): z.infer<typeof actorSchema>[] {
  return state.world.stages.flatMap((stage) => stage.actors);
}

/** 快照道具 → 公共列；词缀与动作按行类型搬回。 */
function snapshotItemValues(item: SnapshotItem) {
  return {
    seq: item.seq,
    ...itemColumnValues({
      ...item,
      affixes: item.affixes as unknown as AffixesByTriggerKind,
      actions: item.actions as unknown as CarriedActionKind[],
    }),
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 事件流参数里的实体 id 跟着换；认不出的 id 丢掉——那指向快照之前就已消失的实体。
 */
function remapPayload(payload: MessagePayload, ids: Map<string, string>): MessagePayload {
  const remapped: MessagePayload = {};
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
      remapped[key] = value;
      continue;
    }
    const mapped = ids.get(value);
    if (mapped !== undefined) {
      remapped[key] = mapped;
    }
  }
  return remapped;
}

function chunked<T>(rows: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}
