import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, max, sql } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { gameMessages, games } from "../../db/schema";
import { GameError } from "../errors";
import type { MessagePayload, MessagePayloadByKind } from "../kernel/message-payload";
import type { MessageState } from "../kernel/world-state";
import type { Executor } from "./rows";

/**
 * 公共事件流（`game_messages`）的读写。
 *
 * 它是上帝视角的世界事实账（server→web 的事件通道），不等于舞台公开广播，也不是
 * 任何 agent 的 memory；受众按 kind 派生。判定路径读整局状态，不读事件流。
 */

/**
 * 一条公共事件；`kind` 归业务，存储层不枚举。
 *
 * 已登记形状的 kind 必填 `payload` 且按 kind 收窄（见 `MessagePayloadByKind`）；
 * 未登记的可省，形状由调用点自己保证。
 */
export type PublicMessage<K extends string = string> = {
  kind: K;
  stageId: string | null;
  targetActorId?: string;
  content: string;
} & (K extends keyof MessagePayloadByKind
  ? { payload: MessagePayloadByKind[K] }
  : { payload?: MessagePayload });

export type GameMessageQuery = {
  /** 只取序号大于它的消息；用于增量推进。 */
  afterSequence?: number;
  /** 单次上限，按 `sequence` 升序取前 N 条。 */
  limit?: number;
};

/**
 * 追加一条公共事件：序号取当前最大值 + 1，时刻取局上此刻，调用点两样都不用给。
 *
 * 同一局的写入由调用方串行化（回合持有 game 行锁）；这里不做重试，冲突显式失败。
 */
export async function appendPublicMessage<K extends string>(
  executor: Executor,
  gameId: string,
  sourceActorId: string | null,
  message: PublicMessage<K>,
): Promise<void> {
  // 从 `games` 左接再按局分组：`games.turnClock` 靠主键函数依赖成立，没有事件时也不会读成 null。
  const [row] = await executor
    .select({
      sequence: sql<number>`coalesce(max(${gameMessages.sequence}), 0)`,
      turnClock: games.turnClock,
    })
    .from(games)
    .leftJoin(gameMessages, eq(gameMessages.gameId, games.id))
    .where(eq(games.id, gameId))
    .groupBy(games.id);
  const turnClock = row?.turnClock;
  if (turnClock === undefined) {
    throw new GameError("not_found", `游戏不存在: ${gameId}`);
  }

  await executor.insert(gameMessages).values({
    id: randomUUID(),
    gameId,
    sequence: Number(row?.sequence ?? 0) + 1,
    turnClock,
    kind: message.kind,
    stageId: message.stageId,
    sourceActorId,
    targetActorId: message.targetActorId ?? null,
    // 未登记 kind 写空对象，读侧只有一种形状。
    payload: message.payload ?? {},
    content: message.content,
  });
}

function toMessageState(row: typeof gameMessages.$inferSelect): MessageState {
  return {
    id: row.id,
    sequence: row.sequence,
    turnClock: row.turnClock,
    kind: row.kind,
    stageId: row.stageId,
    sourceActorId: row.sourceActorId,
    targetActorId: row.targetActorId,
    payload: row.payload,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 公共事件流；按 `sequence` 升序，可选择增量与条数上限。 */
export async function listGameMessages(
  db: Database,
  gameId: string,
  query: GameMessageQuery = {},
): Promise<MessageState[]> {
  const conditions = [eq(gameMessages.gameId, gameId)];
  if (query.afterSequence !== undefined) {
    conditions.push(gt(gameMessages.sequence, query.afterSequence));
  }
  const select = db
    .select()
    .from(gameMessages)
    .where(and(...conditions))
    .orderBy(asc(gameMessages.sequence));
  const rows = query.limit === undefined ? await select : await select.limit(query.limit);
  return rows.map(toMessageState);
}

export async function getGameMessage(
  db: Database,
  gameId: string,
  sequence: number,
): Promise<MessageState | null> {
  const [row] = await db
    .select()
    .from(gameMessages)
    .where(and(eq(gameMessages.gameId, gameId), eq(gameMessages.sequence, sequence)))
    .limit(1);
  return row === undefined ? null : toMessageState(row);
}

/** 公共事件流当前的最大 `sequence`；空事件流为 0（不是错误，只是还没有任何公共事件）。 */
export async function latestMessageSequence(db: Database, gameId: string): Promise<number> {
  const [row] = await db
    .select({ sequence: max(gameMessages.sequence) })
    .from(gameMessages)
    .where(eq(gameMessages.gameId, gameId));
  return row?.sequence ?? 0;
}
