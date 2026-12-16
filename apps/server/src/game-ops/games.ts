/**
 * 控制面的局列表：某个 owner 名下有哪些局、每局跑到哪。
 *
 * 可见性口径与路由的 `requireGameAccess` 相同——非运维只看自己名下未放弃的局。跨 owner 排查
 * 需要白名单或角色，那是鉴权的事，不在这里放宽。
 *
 * 列表只回答「有哪些局、跑到哪」；「这一局此刻在跑什么」是局控制台的事（`GET /jobs`），
 * 不在这里按局批量查一遍。
 */

import type { Database } from "../db/pool";
import type { GameStatus } from "../game/kernel/types";
import { listGames } from "../game/persistence/games";
import { isAdmin } from "../identity";

export type GameSummaryView = {
  id: string;
  slug: string;
  ownerId: string;
  ownerUsername: string;
  /** 世界（剧本）名；这一局用的是哪套内容。缺世界行时为 null。 */
  worldName: string | null;
  name: string;
  status: GameStatus;
  /** 运维关闭字段；active 局为 null。只有 admin 能看到原因。 */
  closedAt: string | null;
  closedBy: string | null;
  closeReason: string | null;
  /** 局主放弃存档的时间；仅 admin 可见。 */
  abandonedAt: string | null;
  contentVersion: string;
  version: number;
  /** 逻辑时钟：已落账的回合数，0 是开局。 */
  clock: number;
  createdAt: string;
  updatedAt: string;
};

export type ListGamesOptions = {
  status?: GameStatus;
  limit?: number;
};

/** 看得见一局的身份：运维看全库，其他人只看自己名下未放弃的局。 */
export type ReadableViewer = { id: string; username: string };

/**
 * 「这个人能不能看这一局」的唯一判据。
 *
 * 路由的 `requireGameAccess` 与列表的 `listGamesOp` 都调它：多一处自己写就多一处会
 * 与它对不上的地方（漏判会把运维挡在外面，多判会把别人的局露给玩家）。
 */
export function canReadGame(
  game: { ownerId: string; abandonedAt: Date | null },
  viewer: ReadableViewer,
): boolean {
  return isAdmin(viewer.username) || (game.ownerId === viewer.id && game.abandonedAt === null);
}

/**
 * 列局：可见性由 `canReadGame` 一处决定，`limit` 在过滤之后才截。
 *
 * 不在 SQL 里按 owner 过滤，是因为判据要只有一份；代价是全表扫一遍再筛，
 * 局的数量级（开发期）远没到需要索引驱动的程度。
 */
export async function listGamesOp(
  db: Database,
  viewer: ReadableViewer,
  options: ListGamesOptions = {},
): Promise<{ games: GameSummaryView[] }> {
  const admin = isAdmin(viewer.username);
  const rows = await listGames(db, options.status === undefined ? {} : { status: options.status });
  const visible = rows.filter((row) => canReadGame(row, viewer)).slice(0, options.limit ?? 50);

  return {
    games: visible.map((row) => ({
      id: row.id,
      slug: row.slug,
      ownerId: row.ownerId,
      ownerUsername: row.ownerUsername,
      worldName: row.worldName,
      name: row.name,
      status: row.status,
      // 关闭对玩家静默：原因、关闭人与时间只回给运维。
      closedAt: admin && row.closedAt !== null ? row.closedAt.toISOString() : null,
      closedBy: admin ? row.closedBy : null,
      closeReason: admin ? row.closeReason : null,
      abandonedAt: admin && row.abandonedAt !== null ? row.abandonedAt.toISOString() : null,
      contentVersion: row.contentVersion,
      version: row.version,
      clock: row.clock,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}
