import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../../db/pool";
import { gamePlayers, games, users, worlds } from "../../db/schema";
import { GameError } from "../errors";
import type { GameStatus } from "../kernel/game-state";
import type { Executor } from "./rows";

/**
 * game 行的读写：定位、窄读元信息、行锁、版本号与生命周期。
 *
 * 一局 ⇄ 一个 world（`worlds_game_unique`），所以 `worldId` 是这局的控制面身份之一；
 * 名字类定位仍按 world 作用域，见 `persistence/actors.ts`。
 */

type Reader = Pick<Database, "select">;
type GameRow = typeof games.$inferSelect;

/**
 * slug 打空后决定「还要不要再查一次 id」，不是输入校验。
 *
 * 用形状检查而不是版本正则：Postgres 的 `uuid` 也接受 nil、v6 / v7 / v8，
 * 写死 `[1-5]` 会让合法的 id 静默变成 `not_found`；反过来这里能通过的串，
 * 数据库一定接受，所以不会把格式错误变成 SQL 错误。
 */
const UUID_SHAPE = z.guid();

/** 纯形状判断；导出只为让边界（nil / v7 / 大写）被测试钉住。 */
export function isUuidShaped(ref: string): boolean {
  return UUID_SHAPE.safeParse(ref).success;
}

/** 读取的公共入口：slug 或 UUID 定位一局；slug 跨用户不唯一时要求使用 id。 */
export async function findGame(db: Reader, ref: string): Promise<GameRow | undefined> {
  // 多取一行：slug 仅在同一局主内唯一，跨用户可能重名，重名时要求调用方改用 id。
  const slugMatches = await db.select().from(games).where(eq(games.slug, ref)).limit(2);
  if (slugMatches.length > 1) {
    throw new GameError("invalid_action", `游戏 slug 不唯一，请使用 id: ${ref}`);
  }
  if (slugMatches[0]) {
    return slugMatches[0];
  }
  if (!isUuidShaped(ref)) {
    return undefined;
  }
  const byId = await db.select().from(games).where(eq(games.id, ref)).limit(1);
  return byId[0];
}

/** 列表里一行局的元信息；不含世界内容，读列表不该装配世界。 */
export type GameListRow = {
  id: string;
  slug: string;
  /** 局主：运维看全库时靠它区分谁是谁的。 */
  ownerId: string;
  ownerUsername: string;
  /**
   * 运行时世界名：建局时从内容模板物化，之后以数据库为准。
   *
   * 用 left join 而不是 inner：缺世界行说明这局建到一半，列表要让它露出来，而不是消失。
   */
  worldName: string | null;
  name: string;
  status: GameStatus;
  /** 运维关闭的时间/人/原因；active 局为空。 */
  closedAt: Date | null;
  closedBy: string | null;
  closeReason: string | null;
  /** 局主放弃存档的时间；未放弃为空。 */
  abandonedAt: Date | null;
  contentVersion: string;
  version: number;
  turnClock: number;
  roundClock: number;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * 列出局；`ownerId` 省略即全库（只给运维用，判定在调用方）。
 *
 * 只读 `games` 与 `users` 两行；活跃作业、玩家数这类跨表读数由调用方另取，别把它变成大 join。
 */
export async function listGames(
  db: Reader,
  options: { ownerId?: string; status?: GameStatus; limit?: number } = {},
): Promise<GameListRow[]> {
  const conditions = [
    options.ownerId === undefined ? undefined : eq(games.ownerId, options.ownerId),
    options.status === undefined ? undefined : eq(games.status, options.status),
  ].filter((condition) => condition !== undefined);

  const query = db
    .select({
      id: games.id,
      slug: games.slug,
      ownerId: games.ownerId,
      ownerUsername: users.username,
      worldName: worlds.name,
      name: games.name,
      status: games.status,
      closedAt: games.closedAt,
      closedBy: games.closedBy,
      closeReason: games.closeReason,
      abandonedAt: games.abandonedAt,
      contentVersion: games.contentVersion,
      version: games.version,
      turnClock: games.turnClock,
      roundClock: games.roundClock,
      createdAt: games.createdAt,
      updatedAt: games.updatedAt,
    })
    .from(games)
    .innerJoin(users, eq(users.id, games.ownerId))
    .leftJoin(worlds, eq(worlds.gameId, games.id))
    .where(conditions.length === 0 ? undefined : and(...conditions))
    .orderBy(desc(games.updatedAt));

  // 不传 limit 时取全部：截断交给上层（可见性过滤之后才轮到条数）。
  return options.limit === undefined ? query : query.limit(options.limit);
}

/**
 * 按 id 批量取局的短引用：作业总览要把 `gameId` 换成能读的 slug 与名字。
 *
 * 只取三个字段：这张表只用来给别的行当标签，不拿它做判断。
 */
export async function listGameRefsByIds(
  db: Reader,
  ids: readonly string[],
): Promise<{ id: string; slug: string; name: string }[]> {
  if (ids.length === 0) {
    return [];
  }
  return db
    .select({ id: games.id, slug: games.slug, name: games.name })
    .from(games)
    .where(inArray(games.id, [...ids]));
}

export type GameMeta = {
  id: string;
  slug: string;
  status: GameStatus;
  /** 局主放弃存档的时间；未放弃为空。 */
  abandonedAt: Date | null;
  contentVersion: string;
  version: number;
  /** 回合时刻：已落账的回合数，0 是开局。 */
  turnClock: number;
  /** 行动轮时刻：已收轮的行动轮数，0 是开局。 */
  roundClock: number;
  playerId: string;
  /** 这局的 world id；按名字定位 actor / stage 时用它做作用域。 */
  worldId: string;
};

/** 只读游戏与玩家 id 的最小信息；给控制类调用方用，不装配世界。 */
export async function getGameMeta(db: Database, ref: string): Promise<GameMeta> {
  const game = await findGame(db, ref);
  if (!game) {
    throw new GameError("not_found", `游戏不存在: ${ref}`);
  }
  const [playerRow] = await db
    .select({ id: gamePlayers.id })
    .from(gamePlayers)
    .where(eq(gamePlayers.gameId, game.id))
    .limit(1);
  if (!playerRow) {
    throw new GameError("invalid_state", `游戏缺少 player: ${game.id}`);
  }
  const [worldRow] = await db
    .select({ id: worlds.id })
    .from(worlds)
    .where(eq(worlds.gameId, game.id))
    .limit(1);
  if (!worldRow) {
    throw new GameError("invalid_state", `游戏缺少 world: ${game.id}`);
  }
  return {
    id: game.id,
    slug: game.slug,
    status: game.status,
    abandonedAt: game.abandonedAt,
    contentVersion: game.contentVersion,
    version: game.version,
    turnClock: game.turnClock,
    roundClock: game.roundClock,
    playerId: playerRow.id,
    worldId: worldRow.id,
  };
}

/** 以行锁读取游戏行：结算类事务用它把同一局的写入串行化。 */
export async function lockGameRow(
  executor: Executor,
  gameId: string,
): Promise<{ id: string; status: GameStatus } | undefined> {
  const [game] = await executor
    .select({ id: games.id, status: games.status })
    .from(games)
    .where(eq(games.id, gameId))
    .limit(1)
    .for("update");
  return game;
}

/**
 * 游戏生命周期的写操作。
 *
 * 返回「这次调用是否真的改了状态」，调用方据此决定要不要递增版本。
 */
export async function closeGameIfActive(
  executor: Executor,
  gameId: string,
  now: Date,
  input: { reason: string; closedBy: string },
): Promise<boolean> {
  const [game] = await executor
    .select({ status: games.status })
    .from(games)
    .where(eq(games.id, gameId))
    .limit(1);
  if (!game) {
    throw new Error(`游戏不存在: ${gameId}`);
  }
  if (game.status === "closed") {
    return false;
  }
  await executor
    .update(games)
    .set({
      status: "closed",
      closedAt: now,
      closedBy: input.closedBy,
      closeReason: input.reason,
      updatedAt: now,
    })
    .where(eq(games.id, gameId));
  return true;
}

/** 幂等标记局主放弃时间：已放弃不再改写。 */
export async function abandonGameRow(
  executor: Executor,
  gameId: string,
  now: Date,
): Promise<boolean> {
  const [game] = await executor
    .select({ abandonedAt: games.abandonedAt })
    .from(games)
    .where(eq(games.id, gameId))
    .limit(1)
    .for("update");
  if (!game) {
    throw new GameError("not_found", `游戏不存在: ${gameId}`);
  }
  if (game.abandonedAt !== null) {
    return false;
  }
  await executor.update(games).set({ abandonedAt: now }).where(eq(games.id, gameId));
  return true;
}

/**
 * 删掉一局：一行，其余靠外键级联。
 *
 * 删就是删，不留归档也不软删；与顺位同一个取舍。进程内的轨迹是旁路，
 * 不跟着数据库走。
 */
export async function deleteGameRow(executor: Executor, gameId: string): Promise<boolean> {
  const deleted = await executor
    .delete(games)
    .where(eq(games.id, gameId))
    .returning({ id: games.id });
  return deleted.length > 0;
}

/**
 * 只读版本号：客户端拿它判断自己手上的视图是否过期。
 *
 * 版本号是「这局被写过几次」的计数，不是一个可以自己维护的值——它只由写入事务推进，
 * 所以读出来就是那一刻世界的样子。
 */
export async function readGameVersion(db: Reader, gameId: string): Promise<number> {
  const [row] = await db
    .select({ version: games.version })
    .from(games)
    .where(eq(games.id, gameId))
    .limit(1);
  if (!row) {
    throw new GameError("not_found", `游戏不存在: ${gameId}`);
  }
  return row.version;
}

/**
 * 递增 game version：一个写入事务推一次，客户端据此判断状态有没有变过。
 *
 * 它不是并发控制：同一局的写入由 `games` 行锁串行化。
 */
export async function bumpGameVersion(
  executor: Executor,
  gameId: string,
  now: Date,
): Promise<void> {
  await executor
    .update(games)
    .set({ version: sql<number>`${games.version} + 1`, updatedAt: now })
    .where(eq(games.id, gameId));
}

/** 只读回合时刻：本局已落账的回合数。 */
export async function readTurnClock(db: Reader, gameId: string): Promise<number> {
  const [row] = await db
    .select({ turnClock: games.turnClock })
    .from(games)
    .where(eq(games.id, gameId))
    .limit(1);
  if (!row) {
    throw new GameError("not_found", `游戏不存在: ${gameId}`);
  }
  return row.turnClock;
}

/** 只读行动轮时刻：本局已收轮的行动轮数。 */
export async function readRoundClock(db: Reader, gameId: string): Promise<number> {
  const [row] = await db
    .select({ roundClock: games.roundClock })
    .from(games)
    .where(eq(games.id, gameId))
    .limit(1);
  if (!row) {
    throw new GameError("not_found", `游戏不存在: ${gameId}`);
  }
  return row.roundClock;
}

/**
 * 推进回合时刻，返回这一回合所在的那一刻。
 *
 * 只在回合真正落账的写事务里调用，且在写这一回合的记忆之前：同一事务内写下的记忆
 * 随后都落这一刻。被拒的回合不调用——没落账就没有过去一刻。
 *
 * 传 `bumpVersion` 时同一条 UPDATE 顺带推版本并写 `updatedAt`。
 */
export async function advanceTurnClock(
  executor: Executor,
  gameId: string,
  options: { bumpVersion?: boolean; now?: Date } = {},
): Promise<number> {
  const [row] = await executor
    .update(games)
    .set({
      turnClock: sql<number>`${games.turnClock} + 1`,
      ...(options.bumpVersion === true
        ? { version: sql<number>`${games.version} + 1`, updatedAt: options.now ?? new Date() }
        : {}),
    })
    .where(eq(games.id, gameId))
    .returning({ turnClock: games.turnClock });
  if (!row) {
    throw new GameError("not_found", `游戏不存在: ${gameId}`);
  }
  return row.turnClock;
}

/**
 * 推进行动轮时刻，返回收轮后的时刻。
 *
 * 只在行动轮真正从进行中转成收轮的同一事务里调用；幂等重放不调用。
 */
export async function advanceRoundClock(executor: Executor, gameId: string): Promise<number> {
  const [row] = await executor
    .update(games)
    .set({ roundClock: sql<number>`${games.roundClock} + 1` })
    .where(eq(games.id, gameId))
    .returning({ roundClock: games.roundClock });
  if (!row) {
    throw new GameError("not_found", `游戏不存在: ${gameId}`);
  }
  return row.roundClock;
}
