import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { agentMemories, agentMemoryMessages, games } from "../../db/schema";
import type { ChatMessage } from "../../llm/types";
import { MEMORY_KINDS, type MemoryKind } from "../memory/kinds";
import type { Actor, Stage, World } from "../world-definition";
import { buildActorOpeningBriefing } from "./prompts";
import { type MessageRow, toChatMessage, toMemoryMessageState, toRow } from "./rows";
import type {
  AgentMemoryState,
  LoadedMemory,
  MemoryExecutor,
  MemoryOwnerType,
  MemoryRow,
} from "./types";

async function createMemory(
  executor: MemoryExecutor,
  gameId: string,
  ownerType: MemoryOwnerType,
  owner: { id: string; name: string },
  systemPrompt: string,
  systemPromptKind: string,
): Promise<MemoryRow> {
  const memoryId = randomUUID();
  const [memory] = await executor
    .insert(agentMemories)
    .values({
      id: memoryId,
      gameId,
      ownerType,
      ownerId: owner.id,
      name: owner.name,
    })
    .returning();
  if (!memory) {
    throw new Error(`创建 agent memory 失败: ${owner.name}`);
  }

  await executor.insert(agentMemoryMessages).values({
    id: randomUUID(),
    memoryId,
    sequence: 1,
    type: "system",
    content: systemPrompt,
    toolCalls: null,
    toolCallId: null,
    metadata: { kind: systemPromptKind },
  });

  return memory;
}

export async function createActorMemory(
  executor: MemoryExecutor,
  gameId: string,
  actor: Pick<Actor, "name" | "profile" | "openingBriefing"> & { id: string; form: string },
  systemPrompt: string,
): Promise<MemoryRow> {
  const memory = await createMemory(
    executor,
    gameId,
    "actor",
    actor,
    systemPrompt,
    MEMORY_KINDS.actorSystemPrompt,
  );
  const openingBriefing = actor.openingBriefing?.trim();
  if (openingBriefing) {
    await appendMemoryMessages(executor, memory.id, [
      {
        type: "human",
        content: buildActorOpeningBriefing(openingBriefing),
        metadata: { kind: MEMORY_KINDS.actorOpeningBriefing },
      },
    ]);
  }
  return memory;
}

export async function createStageMemory(
  executor: MemoryExecutor,
  gameId: string,
  stage: Pick<Stage, "name" | "profile"> & { id: string },
  systemPrompt: string,
): Promise<MemoryRow> {
  return createMemory(
    executor,
    gameId,
    "stage",
    stage,
    systemPrompt,
    MEMORY_KINDS.stageSystemPrompt,
  );
}

export async function createWorldMemory(
  executor: MemoryExecutor,
  gameId: string,
  world: Pick<World, "worldName" | "campaignSetting" | "globalRules"> & { id: string },
  systemPrompt: string,
): Promise<MemoryRow> {
  return createMemory(
    executor,
    gameId,
    "world",
    { id: world.id, name: world.worldName },
    systemPrompt,
    MEMORY_KINDS.worldSystemPrompt,
  );
}

export async function loadAgentMemory(
  db: Pick<Database, "select">,
  gameId: string,
  ownerType: MemoryOwnerType,
  ownerId: string,
): Promise<LoadedMemory | undefined> {
  const row = await loadAgentMemoryRow(db, gameId, ownerType, ownerId);
  if (!row) {
    return undefined;
  }

  const rows = await db
    .select()
    .from(agentMemoryMessages)
    .where(eq(agentMemoryMessages.memoryId, row.id))
    .orderBy(asc(agentMemoryMessages.sequence));

  return { row, messages: rows.map(toChatMessage) };
}

/** 只读记忆行、不读消息历史；只认 owner 与 id 的写入侧用它。 */
export async function loadAgentMemoryRow(
  db: Pick<Database, "select">,
  gameId: string,
  ownerType: MemoryOwnerType,
  ownerId: string,
): Promise<MemoryRow | undefined> {
  const rows = await db
    .select()
    .from(agentMemories)
    .where(
      and(
        eq(agentMemories.gameId, gameId),
        eq(agentMemories.ownerType, ownerType),
        eq(agentMemories.ownerId, ownerId),
      ),
    )
    .limit(1);
  return rows[0];
}

function latestContextUsageRatio(messages: readonly ChatMessage[]): number | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.type !== "ai") {
      continue;
    }
    const raw = message.metadata?.contextUsageRatio;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return raw;
    }
  }
  return undefined;
}

/**
 * 这条记忆所属局的当前时刻。
 *
 * 记忆写入只问「本局此刻是第几刻」，不问这是哪一层的回合：时间在局上，action order / 舞台 /
 * 世界共享同一只表。
 */
async function clockOfMemory(executor: MemoryExecutor, memoryId: string): Promise<number> {
  const [row] = await executor
    .select({ clock: games.clock })
    .from(agentMemories)
    .innerJoin(games, eq(games.id, agentMemories.gameId))
    .where(eq(agentMemories.id, memoryId))
    .limit(1);
  if (!row) {
    throw new Error(`记忆不存在: ${memoryId}`);
  }
  return row.clock;
}

/** 给一条记忆消息盖上时刻；已经带 `at` 的消息（压缩回填）保持原样。 */
function stampTime(message: ChatMessage, at: number): ChatMessage {
  const existing = message.metadata?.at;
  if (typeof existing === "number") {
    return message;
  }
  if (message.type !== "human") {
    return { ...message, metadata: { ...message.metadata, at } };
  }
  return {
    ...message,
    content: `第 ${at} 刻\n\n${message.content}`,
    metadata: { ...message.metadata, at },
  };
}

/**
 * 开场注入是否已经写过。
 *
 * 只读行上的标记，不读消息：消息会被压缩吃掉，标记不会。这是「开场只发生一次」的
 * 唯一判据，压缩之后仍为真。
 */
export function hasOpeningKind(memory: LoadedMemory, kind: MemoryKind): boolean {
  return memory.row.openingKinds.includes(kind);
}

/**
 * 抢占一次开场注入：原子地把类别写进 memory 行，抢到的那一个才写消息。
 *
 * 先读后写不能用作守卫：写入入口不止一个（回合落账、观察直写），压缩又会把旁证
 * 抹掉。`array_append` + `NOT (kind = ANY(...))` 让「只写一次」落在一条 UPDATE 上，
 * 并发与重入都只算一次。
 */
export async function claimOpeningKind(
  executor: MemoryExecutor,
  memory: LoadedMemory,
  kind: MemoryKind,
): Promise<boolean> {
  const [row] = await executor
    .update(agentMemories)
    .set({ openingKinds: sql`array_append(${agentMemories.openingKinds}, ${kind}::text)` })
    .where(
      and(
        eq(agentMemories.id, memory.row.id),
        sql`NOT (${kind}::text = ANY(${agentMemories.openingKinds}))`,
      ),
    )
    .returning({ openingKinds: agentMemories.openingKinds });
  if (!row) {
    return false;
  }
  // 同一事务里后续的 hasOpeningKind 读的是这份刚抢到的行，不必重查。
  memory.row.openingKinds = row.openingKinds;
  return true;
}

/**
 * 追加记忆，并盖上写下这一刻的游戏时刻。
 *
 * 时刻默认取本局现在的值。回合落账时先推进时钟再写记忆，所以这一回合的事实落在
 * 它自己的那一刻；被拒的回合没推进时钟，它的记忆仍落在上一刻。`at` 只给不随
 * 「现在」变的写入用（开局基线）。
 *
 * 序号按「当前最大值 + 1」分配，(memory_id, sequence) 上有唯一索引：并发追加会
 * 显式失败，不会静默错序；同一 owner 的写入由回合持有 game 行锁串行化。
 */
export async function appendMemoryMessages(
  executor: MemoryExecutor,
  memoryId: string,
  messages: readonly ChatMessage[],
  options: { at?: number } = {},
): Promise<number> {
  if (messages.length === 0) {
    return 0;
  }

  const at = options.at ?? (await clockOfMemory(executor, memoryId));
  const stamped = messages.map((message) => stampTime(message, at));

  const [maxRow] = await executor
    .select({ value: sql<number>`coalesce(max(${agentMemoryMessages.sequence}), 0)` })
    .from(agentMemoryMessages)
    .where(eq(agentMemoryMessages.memoryId, memoryId));
  let sequence = Number(maxRow?.value ?? 0);

  const rows = stamped.map((message) => {
    sequence += 1;
    return toRow(memoryId, sequence, message);
  });
  await executor.insert(agentMemoryMessages).values(rows);
  const contextUsageRatio = latestContextUsageRatio(messages);
  await executor
    .update(agentMemories)
    .set({
      updatedAt: new Date(),
      ...(contextUsageRatio === undefined ? {} : { contextUsageRatio }),
    })
    .where(eq(agentMemories.id, memoryId));

  return rows.length;
}

function toMemoryState(memory: MemoryRow, rows: readonly MessageRow[]): AgentMemoryState {
  return {
    id: memory.id,
    ownerType: memory.ownerType,
    ownerId: memory.ownerId,
    name: memory.name,
    contextUsageRatio: memory.contextUsageRatio,
    openingKinds: memory.openingKinds,
    messages: rows.map(toMemoryMessageState),
  };
}

/**
 * 单个 owner 的记忆投影。
 *
 * 与 `loadAgentMemory` 的区别是带序号与时间：它面向“给人看的日志”，不面向下一轮 prompt。
 */
export async function getMemoryState(
  db: Database,
  gameId: string,
  ownerType: MemoryOwnerType,
  ownerId: string,
): Promise<AgentMemoryState | undefined> {
  const memory = await loadAgentMemoryRow(db, gameId, ownerType, ownerId);
  if (!memory) {
    return undefined;
  }
  const rows = await db
    .select()
    .from(agentMemoryMessages)
    .where(eq(agentMemoryMessages.memoryId, memory.id))
    .orderBy(asc(agentMemoryMessages.sequence));
  return toMemoryState(memory, rows);
}

/** 一局全部 owner 的记忆投影；消息一次取回，不做 per-owner 查询。 */
export async function getGameMemories(db: Database, gameId: string): Promise<AgentMemoryState[]> {
  const memories = await db
    .select()
    .from(agentMemories)
    .where(eq(agentMemories.gameId, gameId))
    .orderBy(asc(agentMemories.name));
  if (memories.length === 0) {
    return [];
  }

  const rows = await db
    .select()
    .from(agentMemoryMessages)
    .where(
      inArray(
        agentMemoryMessages.memoryId,
        memories.map((memory) => memory.id),
      ),
    )
    .orderBy(asc(agentMemoryMessages.sequence));

  const byMemory = new Map<string, MessageRow[]>();
  for (const row of rows) {
    const list = byMemory.get(row.memoryId);
    if (list) {
      list.push(row);
    } else {
      byMemory.set(row.memoryId, [row]);
    }
  }

  return memories.map((memory) => toMemoryState(memory, byMemory.get(memory.id) ?? []));
}
