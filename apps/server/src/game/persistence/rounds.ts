import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { actorControls, actors, rounds, roundTurns, stages } from "../../db/schema";
import type { RoundStatus, RoundTurnKind, TurnControl, TurnOrderSnapshot } from "../kernel/round";
import type { Executor } from "./rows";

/**
 * 行动轮的读写。
 *
 * 快照落库后不再更新，所以这里只有「插一条」与「读一条」；走得怎么样从回合账折。
 * 一局最多一条 `active`（部分唯一索引兜住），所以当前行动轮是单行读取。
 */

export type RoundRow = typeof rounds.$inferSelect;
export type RoundTurnRow = typeof roundTurns.$inferSelect;

/** 当前进行中的行动轮；没有就返回 undefined，不抛错——「还没开轮」是正常状态。 */
export async function findActiveRound(
  executor: Executor,
  gameId: string,
): Promise<RoundRow | undefined> {
  const rows = await executor
    .select()
    .from(rounds)
    .where(and(eq(rounds.gameId, gameId), eq(rounds.status, "active")))
    .limit(1);
  return rows[0];
}

/** 这一局的全部行动轮，按开启顺序。 */
export async function listRounds(executor: Executor, gameId: string): Promise<RoundRow[]> {
  return executor
    .select()
    .from(rounds)
    .where(eq(rounds.gameId, gameId))
    .orderBy(asc(rounds.createdAt), asc(rounds.id));
}

/** 最近一个行动轮，含已收轮的：world 占位回合靠它判断「这一轮是不是已经收过了」。 */
export async function findLatestRound(
  executor: Executor,
  gameId: string,
): Promise<RoundRow | undefined> {
  const rows = await executor
    .select()
    .from(rounds)
    .where(eq(rounds.gameId, gameId))
    .orderBy(desc(rounds.createdAt))
    .limit(1);
  return rows[0];
}

/** 按 id 读一行，并确认它属于这一局。 */
export async function findRound(
  executor: Executor,
  gameId: string,
  roundId: string,
): Promise<RoundRow | undefined> {
  const rows = await executor
    .select()
    .from(rounds)
    .where(and(eq(rounds.id, roundId), eq(rounds.gameId, gameId)))
    .limit(1);
  return rows[0];
}

/** 开轮：一行落库。回合顺位之后不会再被写，所以不需要事务。 */
export async function insertRound(
  executor: Executor,
  input: { gameId: string; snapshot: TurnOrderSnapshot },
  now: Date = new Date(),
): Promise<string> {
  const roundId = randomUUID();
  await executor.insert(rounds).values({
    id: roundId,
    gameId: input.gameId,
    layout: input.snapshot.layout,
    status: "active",
    snapshot: input.snapshot,
    createdAt: now,
  });
  return roundId;
}

/** 这一轮的账，按写入顺序。 */
export async function listRoundTurns(executor: Executor, roundId: string): Promise<RoundTurnRow[]> {
  return executor
    .select()
    .from(roundTurns)
    .where(eq(roundTurns.roundId, roundId))
    .orderBy(asc(roundTurns.seq));
}

/** 账上一行的草稿：层次、主体与落账后的回合时刻由调用方给。 */
export type RoundTurnDraft = {
  kind: RoundTurnKind;
  subjectId: string;
  subjectName: string;
  stageId?: string | null;
  turnClock: number;
};

/**
 * 记一笔账：这一轮里，这一层落过一次。
 *
 * 只追加、不做守卫——账是记录，落不进去也不影响回合；推进顺序由回合顺位与客户端定。
 */
export async function appendRoundTurn(
  executor: Executor,
  roundId: string,
  draft: RoundTurnDraft,
  now: Date = new Date(),
): Promise<void> {
  await executor.insert(roundTurns).values({
    id: randomUUID(),
    roundId,
    kind: draft.kind,
    subjectId: draft.subjectId,
    subjectName: draft.subjectName,
    stageId: draft.stageId ?? null,
    turnClock: draft.turnClock,
    at: now,
  });
}

/** 账上要记的角色事实：名字与他此刻所在的舞台。 */
export async function readActorForLedger(
  executor: Executor,
  actorId: string,
): Promise<{ name: string; stageId: string | null; stageName: string | null } | undefined> {
  const [row] = await executor
    .select({ name: actors.name, stageId: actors.stageId, stageName: stages.name })
    .from(actors)
    .leftJoin(stages, eq(stages.id, actors.stageId))
    .where(eq(actors.id, actorId))
    .limit(1);
  return row;
}

/** 名次之外的当下事实：还能不能轮到他，这一回合由谁执行。读出时补，不落库。 */
export type RoundParticipant = { alive: boolean; control: TurnControl };

/**
 * 快照里每个人此刻的生死与执行方，一次往返取齐。
 *
 * 快照不随人的变化回写；生死与接管只在读出时补。快照里的人被删掉后查不到，
 * 由调用方按「不在场」处理。
 */
export async function listRoundParticipants(
  executor: Executor,
  actorIds: readonly string[],
): Promise<Map<string, RoundParticipant>> {
  if (actorIds.length === 0) {
    return new Map();
  }
  const rows = await executor
    .select({
      actorId: actors.id,
      hp: actors.hp,
      controlledBy: actorControls.actorId,
    })
    .from(actors)
    .leftJoin(actorControls, eq(actorControls.actorId, actors.id))
    .where(inArray(actors.id, [...actorIds]));
  return new Map(
    rows.map((row) => [
      row.actorId,
      { alive: row.hp > 0, control: row.controlledBy === null ? "agent" : "player" },
    ]),
  );
}

/** 收轮是打标记；只在 `active` 上生效，返回是否真的从进行中转成了完成。 */
export async function markRoundCompleted(
  executor: Executor,
  roundId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await executor
    .update(rounds)
    .set({ status: "completed" satisfies RoundStatus, completedAt: now })
    .where(and(eq(rounds.id, roundId), eq(rounds.status, "active")))
    .returning({ id: rounds.id });
  return updated.length > 0;
}

/** 移除是删行；账靠外键级联，不留归档。 */
export async function deleteRoundRow(executor: Executor, roundId: string): Promise<boolean> {
  const deleted = await executor
    .delete(rounds)
    .where(eq(rounds.id, roundId))
    .returning({ id: rounds.id });
  return deleted.length > 0;
}
