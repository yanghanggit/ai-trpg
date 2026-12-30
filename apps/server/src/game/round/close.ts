import type { Database } from "../../db/pool";
import { GameError } from "../errors";
import type { RoundState } from "../kernel/round";
import { advanceRoundClock, lockGameRow } from "../persistence/games";
import { deleteRoundRow, findRound, markRoundCompleted } from "../persistence/rounds";
import type { Executor } from "../persistence/rows";
import { projectRound } from "./read";

/**
 * 在调用方的事务里把一个进行中的行动轮转成完成，并推进行动轮时刻。
 *
 * 返回真正完成的那一次；已完成的重放不写账、不推进时钟。
 */
export async function completeActiveRound(
  executor: Executor,
  gameId: string,
  roundId: string,
  now?: Date,
): Promise<boolean> {
  const changed = await markRoundCompleted(executor, roundId, now);
  if (changed) {
    await advanceRoundClock(executor, gameId);
  }
  return changed;
}

/**
 * 收轮：给行动轮打上完成标记，之后它不再收账，也不再挡着开下一轮。
 *
 * 已完成再完成不是错误：直接回同一行、不重复推进时钟；收轮必须可安全重放。
 */
export async function completeRound(
  db: Database,
  gameId: string,
  roundId: string,
): Promise<RoundState> {
  await db.transaction(async (tx) => {
    const game = await lockGameRow(tx, gameId);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${gameId}`);
    }
    const row = await findRound(tx, gameId, roundId);
    if (!row) {
      throw new GameError("not_found", `行动轮不存在: ${roundId}`);
    }
    if (row.status !== "active") {
      return;
    }
    const changed = await completeActiveRound(tx, gameId, row.id);
    if (!changed) {
      throw new GameError("invalid_state", `行动轮状态已变，请重读: ${roundId}`);
    }
  });
  // 读回落库后的行：完成时间以写入的那一列为准，不在内存里另造一个。
  return projectRound(db, await requireRound(db, gameId, roundId));
}

/** 移除：删行，条目随外键级联。已完成与进行中的都能删，删就是不留档。 */
export async function removeRound(
  db: Database,
  gameId: string,
  roundId: string,
): Promise<{ removed: string }> {
  const row = await requireRound(db, gameId, roundId);
  const deleted = await deleteRoundRow(db, row.id);
  if (!deleted) {
    throw new GameError("invalid_state", `行动轮状态已变，请重读: ${roundId}`);
  }
  return { removed: row.id };
}

/** 行动轮必须属于这一局：别人局的 id 一律当不存在，不泄露它存在与否之外的信息。 */
async function requireRound(db: Database, gameId: string, roundId: string) {
  const row = await findRound(db, gameId, roundId);
  if (!row) {
    throw new GameError("not_found", `行动轮不存在: ${roundId}`);
  }
  return row;
}
