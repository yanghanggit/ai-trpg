import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { actionOrders, actionOrderTurns, actorControls, actors, stages } from "../../db/schema";
import type {
  ActionOrderControl,
  ActionOrderSnapshot,
  ActionOrderStatus,
  ActionOrderTurnKind,
} from "../kernel/action-order";
import type { Executor } from "./rows";

/**
 * 行动顺位的读写。
 *
 * 快照落库后不再更新，所以这里只有「插一条」与「读一条」；走得怎么样从回合账折。
 * 一局最多一条 `active`（部分唯一索引兜住），所以当前顺位是单行读取。
 */

export type ActionOrderRow = typeof actionOrders.$inferSelect;
export type ActionOrderTurnRow = typeof actionOrderTurns.$inferSelect;

/** 当前进行中的顺位；没有就返回 undefined，不抛错——「还没开顺位」是正常状态。 */
export async function findActiveActionOrder(
  executor: Executor,
  gameId: string,
): Promise<ActionOrderRow | undefined> {
  const rows = await executor
    .select()
    .from(actionOrders)
    .where(and(eq(actionOrders.gameId, gameId), eq(actionOrders.status, "active")))
    .limit(1);
  return rows[0];
}

/** 这一局的全部顺位，按开启顺序。 */
export async function listActionOrders(
  executor: Executor,
  gameId: string,
): Promise<ActionOrderRow[]> {
  return executor
    .select()
    .from(actionOrders)
    .where(eq(actionOrders.gameId, gameId))
    .orderBy(asc(actionOrders.createdAt), asc(actionOrders.id));
}

/** 最近一条顺位，含已收尾的：world 占位回合靠它判断「这一遍是不是已经收过了」。 */
export async function findLatestActionOrder(
  executor: Executor,
  gameId: string,
): Promise<ActionOrderRow | undefined> {
  const rows = await executor
    .select()
    .from(actionOrders)
    .where(eq(actionOrders.gameId, gameId))
    .orderBy(desc(actionOrders.createdAt))
    .limit(1);
  return rows[0];
}

/** 按 id 读一行，并确认它属于这一局。 */
export async function findActionOrder(
  executor: Executor,
  gameId: string,
  orderId: string,
): Promise<ActionOrderRow | undefined> {
  const rows = await executor
    .select()
    .from(actionOrders)
    .where(and(eq(actionOrders.id, orderId), eq(actionOrders.gameId, gameId)))
    .limit(1);
  return rows[0];
}

/** 开顺位：一行落库。快照之后不会再被写，所以不需要事务。 */
export async function insertActionOrder(
  executor: Executor,
  input: { gameId: string; snapshot: ActionOrderSnapshot },
  now: Date = new Date(),
): Promise<string> {
  const orderId = randomUUID();
  await executor.insert(actionOrders).values({
    id: orderId,
    gameId: input.gameId,
    strategy: input.snapshot.strategy,
    status: "active",
    snapshot: input.snapshot,
    createdAt: now,
  });
  return orderId;
}

/** 这一遍的账，按写入顺序。 */
export async function listActionOrderTurns(
  executor: Executor,
  orderId: string,
): Promise<ActionOrderTurnRow[]> {
  return executor
    .select()
    .from(actionOrderTurns)
    .where(eq(actionOrderTurns.orderId, orderId))
    .orderBy(asc(actionOrderTurns.seq));
}

/** 账上一行的草稿：层次、主体与落账后的时刻由调用方给。 */
export type ActionOrderTurnDraft = {
  kind: ActionOrderTurnKind;
  subjectId: string;
  subjectName: string;
  stageId?: string | null;
  clock: number;
};

/**
 * 记一笔账：这一遍里，这一层落过一次。
 *
 * 只追加、不做守卫——账是记录，落不进去也不影响回合；推进顺序由计划与客户端定。
 */
export async function appendActionOrderTurn(
  executor: Executor,
  orderId: string,
  draft: ActionOrderTurnDraft,
  now: Date = new Date(),
): Promise<void> {
  await executor.insert(actionOrderTurns).values({
    id: randomUUID(),
    orderId,
    kind: draft.kind,
    subjectId: draft.subjectId,
    subjectName: draft.subjectName,
    stageId: draft.stageId ?? null,
    clock: draft.clock,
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
export type OrderParticipant = { alive: boolean; control: ActionOrderControl };

/**
 * 计划里每个人此刻的生死与执行方，一次往返取齐。
 *
 * 计划是快照，人是会变的；所以生死与接管只在读出时补。计划里的人被删掉后查不到，
 * 由调用方按「不在场」处理。
 */
export async function listOrderParticipants(
  executor: Executor,
  actorIds: readonly string[],
): Promise<Map<string, OrderParticipant>> {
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

/** 收尾是打标记；只在 `active` 上生效，返回是否真的从进行中转成了完成。 */
export async function markActionOrderCompleted(
  executor: Executor,
  orderId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await executor
    .update(actionOrders)
    .set({ status: "completed" satisfies ActionOrderStatus, completedAt: now })
    .where(and(eq(actionOrders.id, orderId), eq(actionOrders.status, "active")))
    .returning({ id: actionOrders.id });
  return updated.length > 0;
}

/** 移除是删行；账靠外键级联，不留归档。 */
export async function deleteActionOrderRow(executor: Executor, orderId: string): Promise<boolean> {
  const deleted = await executor
    .delete(actionOrders)
    .where(eq(actionOrders.id, orderId))
    .returning({ id: actionOrders.id });
  return deleted.length > 0;
}
