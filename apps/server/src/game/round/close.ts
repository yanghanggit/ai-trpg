import type { Database } from "../../db/pool";
import { GameError } from "../errors";
import type { RoundState } from "../kernel/round";
import { deleteRoundRow, findRound, markRoundCompleted } from "../persistence/rounds";
import { projectRound } from "./read";

/**
 * 收轮：给行动轮打上完成标记，之后它不再收账，也不再挡着开下一轮。
 *
 * 已完成再完成不是错误，直接回同一行：客户端自己判定何时收轮，「收轮」这个动作在网络
 * 重试下必须可以重放，否则一次成功的收轮会被当成失败展示给用户。
 */
export async function completeRound(
  db: Database,
  gameId: string,
  roundId: string,
): Promise<RoundState> {
  const row = await requireRound(db, gameId, roundId);
  if (row.status === "active") {
    const changed = await markRoundCompleted(db, row.id);
    if (!changed) {
      throw new GameError("invalid_state", `行动轮状态已变，请重读: ${roundId}`);
    }
  }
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
