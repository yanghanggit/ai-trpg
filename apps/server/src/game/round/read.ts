import type { Database } from "../../db/pool";
import type { RoundSlotState, RoundState } from "../kernel/round";
import { readGameVersion, readRoundClock, readTurnClock } from "../persistence/games";
import {
  findActiveRound,
  findLatestRound,
  findRound,
  listRoundParticipants,
  listRoundTurns,
  type RoundRow,
} from "../persistence/rounds";
import { foldTurns, lanesOf, nextSlotsOf, slotsOf, worldTurnPendingOf } from "./snapshot";

/**
 * 读投影：快照 + 从账上折出来的读数。
 *
 * 不给 id 就读当前进行中的那条；没有则返回 `null`，不用抛错区分「没开」与「已移除」。
 * 快照原样给出（下标即名次），生死、执行方与「走过没有」都是读出时补的当下事实。
 */
export async function readRound(
  db: Database,
  gameId: string,
  roundId?: string,
): Promise<RoundState | null> {
  const row =
    roundId === undefined
      ? await findActiveRound(db, gameId)
      : await findRound(db, gameId, roundId);
  if (!row) {
    return null;
  }
  return projectRound(db, row);
}

/**
 * 最近一个行动轮，含已收轮的。
 *
 * world 占位回合用它判断「这一轮是不是已经收过了」：收过就幂等跳过，而不是报错。
 */
export async function readLatestRound(db: Database, gameId: string): Promise<RoundState | null> {
  const row = await findLatestRound(db, gameId);
  return row === undefined ? null : projectRound(db, row);
}

export async function projectRound(db: Database, row: RoundRow): Promise<RoundState> {
  const snapshot = row.snapshot;
  const lanes = lanesOf(snapshot);
  const [turns, participants] = await Promise.all([
    listRoundTurns(db, row.id),
    listRoundParticipants(
      db,
      slotsOf(snapshot).map((slot) => slot.actorId),
    ),
  ]);
  const facts = foldTurns(turns);
  // 摊平成一份槽位，各带所属车道；`line` 的车道没有舞台。
  const slots: RoundSlotState[] = lanes.flatMap((lane) =>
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
    turnClock: await readTurnClock(db, row.gameId),
    roundClock: await readRoundClock(db, row.gameId),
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
