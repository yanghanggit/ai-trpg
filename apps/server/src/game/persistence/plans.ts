import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { turnPlans } from "../../db/schema";
import { GameError } from "../errors";
import type { ActorPlan } from "../kernel/plan/actor";
import type { StagePlan } from "../kernel/plan/stage";
import type { WorldPlan } from "../kernel/plan/world";
import type { KnowledgeRecall } from "../memory/knowledge-recall";

/** 计划归属的回合层。 */
export type TurnPlanKind = "actor" | "stage" | "world";

/** 计划的生命周期：规划中 → 可执行。执行消费或放弃后行即删除。 */
export type TurnPlanStatus = "planning" | "ready";

export type TurnPlanPayload = ActorPlan | StagePlan | WorldPlan;

export type TurnPlanMeta = {
  /** actor 计划由哪条控制入口产生；stage / world 不填。 */
  control?: "agent" | "player";
  /** agent loop 是否走到终结工具；玩家提交的计划不填。 */
  loopSuccess?: boolean;
  waitFallbackNote?: string;
  orderNote?: string;
  dialogueBlocked?: {
    reason: string;
    categories: string[];
    failureKind?: string;
    auditId?: string;
  };
  knowledgeRecalls?: KnowledgeRecall[];
  /** 规划与落账共用的回合轨迹 id。 */
  traceTurnId?: string;
};

export type TurnPlanRecord = typeof turnPlans.$inferSelect;

export type TurnPlanInput<
  P extends TurnPlanPayload = TurnPlanPayload,
  M extends TurnPlanMeta = TurnPlanMeta,
> = {
  id: string;
  gameId: string;
  kind: TurnPlanKind;
  subjectId: string;
  subjectName: string;
  status: TurnPlanStatus;
  plan: P | null;
  meta: M;
};

/** 事务执行器：调用方决定传 `db` 还是 `tx`。 */
type PlanExecutor = Pick<Database, "select" | "insert" | "update" | "delete">;

export async function insertTurnPlan(db: PlanExecutor, input: TurnPlanInput): Promise<void> {
  await db.insert(turnPlans).values({
    id: input.id,
    gameId: input.gameId,
    kind: input.kind,
    subjectId: input.subjectId,
    subjectName: input.subjectName,
    status: input.status,
    plan: input.plan,
    meta: input.meta,
  });
}

export async function readTurnPlan(
  db: PlanExecutor,
  gameId: string,
  planId: string,
): Promise<TurnPlanRecord | null> {
  const rows = await db
    .select()
    .from(turnPlans)
    .where(and(eq(turnPlans.id, planId), eq(turnPlans.gameId, gameId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function requireTurnPlan(
  db: PlanExecutor,
  gameId: string,
  planId: string,
): Promise<TurnPlanRecord> {
  const record = await readTurnPlan(db, gameId, planId);
  if (!record) {
    throw new GameError("not_found", `计划不存在: ${planId}`);
  }
  return record;
}

export async function markTurnPlanReady(
  db: PlanExecutor,
  gameId: string,
  planId: string,
  plan: TurnPlanPayload,
  meta: TurnPlanMeta,
): Promise<TurnPlanRecord> {
  const rows = await db
    .update(turnPlans)
    .set({ status: "ready", plan, meta })
    .where(
      and(eq(turnPlans.id, planId), eq(turnPlans.gameId, gameId), eq(turnPlans.status, "planning")),
    )
    .returning();
  const record = rows[0];
  if (!record) {
    throw new GameError("not_found", `计划不存在或已放弃: ${planId}`);
  }
  return record;
}

export async function removeTurnPlan(
  db: PlanExecutor,
  gameId: string,
  planId: string,
): Promise<boolean> {
  const rows = await db
    .delete(turnPlans)
    .where(and(eq(turnPlans.id, planId), eq(turnPlans.gameId, gameId)))
    .returning({ id: turnPlans.id });
  return rows.length > 0;
}

/** 一份就绪计划的身份条件：读回与消费共用，两边不能各写一份。 */
function readyPlanScope(input: {
  gameId: string;
  planId: string;
  kind: TurnPlanKind;
  subjectId: string;
}) {
  return and(
    eq(turnPlans.id, input.planId),
    eq(turnPlans.gameId, input.gameId),
    eq(turnPlans.kind, input.kind),
    eq(turnPlans.subjectId, input.subjectId),
    eq(turnPlans.status, "ready"),
  );
}

/**
 * 读回一份就绪计划当落账输入：归属、主体、kind 与状态对不上就当作凭据不可用，
 * 不退回调用方手里的副本。
 */
export async function readReadyTurnPlan<P extends TurnPlanPayload>(
  db: PlanExecutor,
  input: { gameId: string; planId: string; kind: TurnPlanKind; subjectId: string },
): Promise<P> {
  const rows = await db
    .select({ plan: turnPlans.plan })
    .from(turnPlans)
    .where(readyPlanScope(input))
    .limit(1);
  const plan = rows[0]?.plan;
  if (plan == null) {
    throw new GameError("invalid_state", "计划已被消费或不存在");
  }
  return plan as P;
}

/**
 * 落账事务消费计划：必须是一份就绪、归属与主体都对得上的计划。
 *
 * 在事务内删行，成功与拒绝都随本事务提交；并发执行同一份计划只有一个能删到。
 */
export async function consumeTurnPlanInTx(
  tx: PlanExecutor,
  input: { gameId: string; planId: string; kind: TurnPlanKind; subjectId: string },
): Promise<void> {
  const rows = await tx
    .delete(turnPlans)
    .where(readyPlanScope(input))
    .returning({ id: turnPlans.id });
  if (rows.length === 0) {
    throw new GameError("invalid_state", "计划已被消费或不存在");
  }
}

export type ListTurnPlansFilter = {
  status?: TurnPlanStatus;
  kind?: TurnPlanKind;
  subjectId?: string;
  limit?: number;
};

/** 列一局的计划；按创建时间倒序，id 兜底保证顺序可复现。 */
export async function listTurnPlans(
  db: PlanExecutor,
  gameId: string,
  filter: ListTurnPlansFilter = {},
): Promise<TurnPlanRecord[]> {
  const conditions = [
    eq(turnPlans.gameId, gameId),
    ...(filter.status === undefined ? [] : [eq(turnPlans.status, filter.status)]),
    ...(filter.kind === undefined ? [] : [eq(turnPlans.kind, filter.kind)]),
    ...(filter.subjectId === undefined ? [] : [eq(turnPlans.subjectId, filter.subjectId)]),
  ];
  return db
    .select()
    .from(turnPlans)
    .where(and(...conditions))
    .orderBy(desc(turnPlans.createdAt), desc(turnPlans.id))
    .limit(filter.limit ?? 100);
}
