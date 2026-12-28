/**
 * 行动顺位的四件事：开一条、读当前、标记完成、删除。
 *
 * 建议流程就是这四步 + 推回合：开 → 按顺位推回合 → 标记完成（world 落账会自己做）→ 删除 →
 * 再开一条。这里都只动这条顺位，不推进任何回合；引擎不强制顺序，客户端可以跳过中间步骤。
 */

import type { Database } from "../db/pool";
import { completeActionOrder, removeActionOrder } from "../game/action-order/close";
import { openActionOrder } from "../game/action-order/open";
import { readActionOrder } from "../game/action-order/read";
import { getGameStateSlice } from "../game/game-state";
import type { ActionOrderState, ActionOrderStrategy } from "../game/kernel/action-order";
import { getGameMeta } from "../game/persistence/games";

/** 开一条顺位：布局在这一刻定死，一条顺位只属于一种布局。 */
export async function createActionOrderOp(
  db: Database,
  gameRef: string,
  strategy?: ActionOrderStrategy,
): Promise<{ order: ActionOrderState }> {
  const state = await getGameStateSlice(db, gameRef);
  return { order: await openActionOrder(db, state, strategy) };
}

/**
 * 不给 id 就读当前进行中的那张；没有（或已收尾）就回 `null`，不是错误。
 *
 * 快照与读数在一份里：`slots` 是快照里的槽位，`nextActors` / `acted` / `worldPending` 是折出来的。
 */
export async function readActionOrderOp(
  db: Database,
  gameRef: string,
  orderId?: string,
): Promise<{ order: ActionOrderState | null }> {
  const game = await getGameMeta(db, gameRef);
  return { order: await readActionOrder(db, game.id, orderId) };
}

export async function completeActionOrderOp(
  db: Database,
  gameRef: string,
  orderId: string,
): Promise<{ order: ActionOrderState }> {
  const game = await getGameMeta(db, gameRef);
  return { order: await completeActionOrder(db, game.id, orderId) };
}

export async function removeActionOrderOp(
  db: Database,
  gameRef: string,
  orderId: string,
): Promise<{ removed: string }> {
  const game = await getGameMeta(db, gameRef);
  return removeActionOrder(db, game.id, orderId);
}
