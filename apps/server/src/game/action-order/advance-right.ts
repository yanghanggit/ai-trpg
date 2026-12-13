import type { Database } from "../../db/pool";
import {
  findActiveActionOrder,
  listActionOrderTurns,
  listOrderParticipants,
} from "../persistence/action-orders";
import { slotsOf } from "./snapshot";

/**
 * 推权：这一遍由谁推进。
 *
 * 判据在账上：出现过玩家落账的**角色回合**，这一遍就归玩家端。空回合、舞台回合与 world
 * 收尾都不算——它们是编排补的格子，不代表有人在玩。
 *
 * 谁由玩家端提交按读出时的绑定算，不是「快照里有玩家角色」：有绑定但没人动手仍是无人局。
 */
export type AdvanceRight = {
  /** 这一遍里第一个落账的玩家角色名；没有人动过时为 null。 */
  player: string | null;
};

export async function readAdvanceRight(db: Database, gameId: string): Promise<AdvanceRight> {
  const order = await findActiveActionOrder(db, gameId);
  if (!order) {
    return { player: null };
  }
  const turns = await listActionOrderTurns(db, order.id);
  const acted = turns.filter((turn) => turn.kind === "actor");
  if (acted.length === 0) {
    return { player: null };
  }
  const participants = await listOrderParticipants(
    db,
    slotsOf(order.snapshot).map((slot) => slot.actorId),
  );
  const playerActorTurn = acted.find(
    (turn) => participants.get(turn.subjectId)?.control === "player",
  );
  return { player: playerActorTurn?.subjectName ?? null };
}
