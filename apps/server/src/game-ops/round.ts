/**
 * 行动轮的四件事：开一轮、读当前、收轮、删除。
 *
 * 建议流程就是这四步 + 推回合：开 → 按回合顺位推回合 → 收轮（world 落账会自己做）→ 删除 →
 * 再开一轮。这里都只动这一轮，不推进任何回合；引擎不强制顺序，客户端可以跳过中间步骤。
 */

import type { Database } from "../db/pool";
import { getGameStateSlice } from "../game/game-state";
import type { RoundState, TurnOrderLayout } from "../game/kernel/round";
import { getGameMeta } from "../game/persistence/games";
import { completeRound, removeRound } from "../game/round/close";
import { openRound } from "../game/round/open";
import { readRound } from "../game/round/read";

/** 开一轮：布局在这一刻定死。 */
export async function createRoundOp(
  db: Database,
  gameRef: string,
  layout?: TurnOrderLayout,
): Promise<{ round: RoundState }> {
  const state = await getGameStateSlice(db, gameRef);
  return { round: await openRound(db, state, layout) };
}

/**
 * 不给 id 就读当前进行中的那一轮；没有（或已收轮）就回 `null`，不是错误。
 *
 * 回合顺位与读数在一份里：`slots` 是快照里的槽位，`nextActors` / `acted` / `worldTurnPending` 是折出来的。
 */
export async function readRoundOp(
  db: Database,
  gameRef: string,
  roundId?: string,
): Promise<{ round: RoundState | null }> {
  const game = await getGameMeta(db, gameRef);
  return { round: await readRound(db, game.id, roundId) };
}

export async function completeRoundOp(
  db: Database,
  gameRef: string,
  roundId: string,
): Promise<{ round: RoundState }> {
  const game = await getGameMeta(db, gameRef);
  return { round: await completeRound(db, game.id, roundId) };
}

export async function removeRoundOp(
  db: Database,
  gameRef: string,
  roundId: string,
): Promise<{ removed: string }> {
  const game = await getGameMeta(db, gameRef);
  return removeRound(db, game.id, roundId);
}
