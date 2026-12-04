import type { Database } from "../../db/pool";
import { allActors } from "../actor-state";
import { GameError } from "../errors";
import type { ActionOrderPlan, ActionOrderState, GameStateSlice } from "../kernel/types";
import { orderActors } from "../numbers/ordering";
import { findActiveActionOrder, insertActionOrder } from "../persistence/action-orders";
import { readActionOrder } from "./read";

/** 部分唯一索引会挡住第二张进行中的顺位：那是「别人先开了」，不是服务器故障。 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if ((error as { code?: unknown }).code === "23505") {
    return true;
  }
  return isUniqueViolation((error as { cause?: unknown }).cause);
}

/**
 * 开一条顺位：先后由服务端算，调用方只回答「现在开一条」。
 *
 * 这里只做顺位该做的事——取此刻的 actor、把 numbers 排好的先后落成一份计划、写一行。
 * 「谁排前面」的判定在 `numbers/ordering.ts`，本文件不认识敏捷。
 *
 * 计划写下之后永不再改：一条顺位走一遍，下一遍重开一条。所以这里没有事务，
 * 也没有「一局已有进行中的顺位」之外的并发问题。
 */
export async function openActionOrder(
  db: Database,
  state: GameStateSlice,
): Promise<ActionOrderState> {
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  if (await findActiveActionOrder(db, state.game.id)) {
    throw new GameError("invalid_state", "已有进行中的行动顺位，先收工或移除它");
  }

  const actors = allActors(state);
  const ordered = orderActors(actors.map(({ actor }) => actor));
  if (ordered.length === 0) {
    throw new GameError("invalid_state", "没有可进入顺位的 actor");
  }
  const names = new Map(actors.map(({ actor }) => [actor.id, actor.name]));
  const plan: ActionOrderPlan = {
    strategy: "line",
    slots: ordered.map(({ actorId, agility }) => ({
      actorId,
      actorName: names.get(actorId) ?? actorId,
      agility,
    })),
  };

  // 先查再插只是为了让失败带上人话；真正的兜底是 `action_orders_game_active_unique`。
  // 两个客户端同时开（都在跑五步循环）时，后来那条撞索引，仍然当成「已有进行中的顺位」。
  const orderId = await insertActionOrder(db, { gameId: state.game.id, plan }).catch(
    (error: unknown) => {
      if (isUniqueViolation(error)) {
        throw new GameError("invalid_state", "已有进行中的行动顺位，先收工或移除它");
      }
      throw error;
    },
  );
  const order = await readActionOrder(db, state.game.id, orderId);
  if (!order) {
    throw new GameError("invalid_state", `行动顺位写入后读不回来: ${orderId}`);
  }
  return order;
}
