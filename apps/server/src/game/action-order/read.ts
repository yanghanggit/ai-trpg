import type { Database } from "../../db/pool";
import type { ActionOrderSlotState, ActionOrderState } from "../kernel/action-order";
import {
  type ActionOrderRow,
  findActionOrder,
  findActiveActionOrder,
  findLatestActionOrder,
  listActionOrderTurns,
  listOrderParticipants,
} from "../persistence/action-orders";
import { readGameClock, readGameVersion } from "../persistence/games";
import { foldTurns, lanesOf, nextSlotsOf, slotsOf, worldTurnPendingOf } from "./snapshot";

/**
 * 读投影：快照 + 从账上折出来的读数。
 *
 * 不给 id 就读当前进行中的那条；没有则返回 `null`，不用抛错区分「没开」与「已移除」。
 * 快照原样给出（下标即名次），生死、执行方与「走过没有」都是读出时补的当下事实。
 */
export async function readActionOrder(
  db: Database,
  gameId: string,
  orderId?: string,
): Promise<ActionOrderState | null> {
  const row =
    orderId === undefined
      ? await findActiveActionOrder(db, gameId)
      : await findActionOrder(db, gameId, orderId);
  if (!row) {
    return null;
  }
  return projectActionOrder(db, row);
}

/**
 * 最近一条顺位，含已收尾的。
 *
 * world 占位回合用它判断「这一遍是不是已经收过了」：收过就幂等跳过，而不是报错。
 */
export async function readLatestActionOrder(
  db: Database,
  gameId: string,
): Promise<ActionOrderState | null> {
  const row = await findLatestActionOrder(db, gameId);
  return row === undefined ? null : projectActionOrder(db, row);
}

export async function projectActionOrder(
  db: Database,
  row: ActionOrderRow,
): Promise<ActionOrderState> {
  const snapshot = row.snapshot;
  const lanes = lanesOf(snapshot);
  const [turns, participants] = await Promise.all([
    listActionOrderTurns(db, row.id),
    listOrderParticipants(
      db,
      slotsOf(snapshot).map((slot) => slot.actorId),
    ),
  ]);
  const facts = foldTurns(turns);
  // 摊平成一份槽位，各带所属车道；`line` 的车道没有舞台。
  const slots: ActionOrderSlotState[] = lanes.flatMap((lane) =>
    lane.slots.map((slot) => {
      const participant = participants.get(slot.actorId);
      return {
        actorId: slot.actorId,
        actorName: slot.actorName,
        agility: slot.stats.agility,
        laneId: lane.laneId,
        alive: participant?.alive ?? false,
        control: participant?.control ?? "agent",
        acted: facts.acted.has(slot.actorId),
        empty: facts.empty.has(slot.actorId),
      };
    }),
  );
  return {
    layout: row.layout,
    id: row.id,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt === null ? null : row.completedAt.toISOString(),
    gameClock: await readGameClock(db, row.gameId),
    gameVersion: await readGameVersion(db, row.gameId),
    slots,
    nextActors: nextSlotsOf(lanes, facts).map(({ laneId, slot }) => ({
      actorId: slot.actorId,
      actorName: slot.actorName,
      control: participants.get(slot.actorId)?.control ?? "agent",
      // 死者也会轮到：客户端读到 false 就替他记一个空回合，而不是跳过。
      alive: participants.get(slot.actorId)?.alive ?? false,
      laneId,
    })),
    worldTurnPending: worldTurnPendingOf({ status: row.status, slots: slotsOf(snapshot), facts }),
    stageTurns: [...facts.stageTurns],
  };
}
