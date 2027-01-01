/** 业务路由共享的参数形状、身份门与回合版本字段。 */

import { z } from "zod";
import type { Database } from "../db/pool";
import { findGame } from "../game/persistence/games";
import { canReadGame } from "../game-ops/games";
import { isAdmin } from "../identity";
import { HttpError } from "./errors";
import type { AuthUser } from "./session";

export const gameParams = z.object({ game: z.string().trim().min(1) });

export const actorParams = gameParams.extend({ actor: z.string().trim().min(1) });

/**
 * 一条请求入队一个回合：一个 actor、一个舞台，或一个 world 占位收轮。
 *
 * `expectedVersion` 是客户端读到的那份视图的版本，执行开始时才比对——入队到开跑之间
 * 世界可能已经被别的回合改过。
 */
export const turnVersionBody = {
  expectedVersion: z.number().int().min(0).optional(),
};

export const actorTurnResponse = z.record(z.string(), z.unknown());

/**
 * 定位一局并要求调用者能读它：未放弃局的局主，或运维。
 *
 * 读与推进走这一条，以角色身份写入走 `requireGameOwner`——两个门分开，是因为
 * 「能看这一局」与「能替这一局里的人做决定」不是同一种权限。
 *
 * slug 仅在同一局主内唯一，`findGame` 在跨用户重名时会失败——那是正确行为，
 * 客户端应改用 id。
 */
export async function requireGameAccess(
  db: Database,
  gameRef: string,
  user: AuthUser,
): Promise<void> {
  const game = await findGame(db, gameRef);
  if (!game) {
    throw new HttpError(404, "not_found", `游戏不存在: ${gameRef}`);
  }
  // 可见性判据只写一遍（`canReadGame`）：列表与路由同一个函数。
  if (!canReadGame(game, user)) {
    throw new HttpError(403, "forbidden", "无权访问该局");
  }
}

/** 以角色身份写入的门：只有局主能过，运维不能；已放弃的存档只允许再次调用放弃。 */
export async function requireGameOwner(
  db: Database,
  gameRef: string,
  user: AuthUser,
  options: { allowAbandoned?: boolean } = {},
): Promise<void> {
  const game = await findGame(db, gameRef);
  if (!game) {
    throw new HttpError(404, "not_found", `游戏不存在: ${gameRef}`);
  }
  if (game.ownerId !== user.id) {
    throw new HttpError(403, "forbidden", "以角色身份行动只属于局主");
  }
  if (options.allowAbandoned !== true && game.abandonedAt !== null) {
    throw new HttpError(403, "forbidden", "存档已放弃");
  }
}

/** 运维只读：admin 不得推进任何回合。 */
export function guardAdvanceRight(user: AuthUser): void {
  if (isAdmin(user.username)) {
    throw new HttpError(403, "forbidden", "运维只读，不能推进回合");
  }
}
