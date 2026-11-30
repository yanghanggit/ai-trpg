import type { Database } from "../../db/pool";
import { GameError } from "../errors";
import { bumpGameVersion, closeGameIfActive, lockGameRow } from "../persistence/games";

/**
 * 运维关闭一局：状态位翻成 closed，记录关闭人与原因。
 *
 * 这是生命周期唯一的转移点，只属于运维入口；玩家端不能关闭，world 也不能。
 * 关闭对玩家完全静默：不写公共事件、不写任何 agent memory，只改 games 行与版本。
 * 只做单向转移，不铺开结局、评分与归档；重复关闭回同一份状态，第一次的原因不被覆盖。
 */
export type CloseGameInput = {
  /** 运维关闭原因；玩家不可见。 */
  reason: string;
  /** 发起关闭的运维用户名快照。 */
  closedBy: string;
};

export async function closeGame(
  db: Database,
  gameId: string,
  input: CloseGameInput,
): Promise<{ closed: boolean }> {
  const reason = input.reason.trim();
  const closedBy = input.closedBy.trim();
  if (reason.length === 0) {
    throw new GameError("invalid_action", "关闭原因不能为空");
  }
  if (closedBy.length === 0) {
    throw new GameError("invalid_action", "关闭人不能为空");
  }
  return db.transaction(async (tx) => {
    const game = await lockGameRow(tx, gameId);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${gameId}`);
    }
    const now = new Date();
    const closed = await closeGameIfActive(tx, gameId, now, { reason, closedBy });
    if (!closed) {
      return { closed };
    }
    // 关闭也是一次写入：客户端的视图版本必须跟着变，否则它拿旧版本去比对永远对不上。
    await bumpGameVersion(tx, gameId, now);
    return { closed };
  });
}
