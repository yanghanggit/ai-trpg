import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { deathTasks } from "../../db/schema";
import type { DeathTaskState, DeathTaskStatus } from "../kernel/types";
import type { Executor } from "./rows";

/**
 * 死亡收尾任务的读写。
 *
 * 一条任务只服务一次死亡：宣布（`death_settled_at`）照旧是权威事实，
 * 本表记录「这次死亡由谁触发」以及尸体外观/掉落的作业进度。
 * 未完成的三态（pending / declared / running）按 actor 唯一，避免同一具尸体被并发认领两次。
 */

type DeathTaskRow = typeof deathTasks.$inferSelect;

export type DeathTaskDraft = {
  gameId: string;
  actorId: string;
  actorName: string;
  stageId: string;
  triggerActorId?: string | null;
  triggerActorName?: string | null;
  triggerOrderId?: string | null;
  triggerRound?: number | null;
  triggerActionIndex?: number | null;
  /** 致死动作种类；情景条件按它还原死因。 */
  cause?: string | null;
};

const ACTIVE_STATUSES: readonly DeathTaskStatus[] = ["pending", "declared", "running"];

export function deathTaskState(row: DeathTaskRow): DeathTaskState {
  return {
    id: row.id,
    gameId: row.gameId,
    actorId: row.actorId,
    actorName: row.actorName,
    stageId: row.stageId,
    triggerActorId: row.triggerActorId,
    triggerActorName: row.triggerActorName,
    triggerOrderId: row.triggerOrderId,
    triggerRound: row.triggerRound,
    triggerActionIndex: row.triggerActionIndex,
    status: row.status,
    declaredAt: row.declaredAt === null ? null : row.declaredAt.toISOString(),
    startedAt: row.startedAt === null ? null : row.startedAt.toISOString(),
    finishedAt: row.finishedAt === null ? null : row.finishedAt.toISOString(),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 同一 actor 当前未完成的死亡任务；没有就返回 undefined。 */
export async function findActiveDeathTask(
  executor: Executor,
  gameId: string,
  actorId: string,
): Promise<DeathTaskRow | undefined> {
  const [row] = await executor
    .select()
    .from(deathTasks)
    .where(
      and(
        eq(deathTasks.gameId, gameId),
        eq(deathTasks.actorId, actorId),
        inArray(deathTasks.status, [...ACTIVE_STATUSES]),
      ),
    )
    .limit(1);
  return row;
}

/**
 * 确保一次死亡有任务：已有未完成任务就复用，没有再插入。
 *
 * 并发插入由 `death_tasks_active_actor_unique` 兜住；冲突时回读赢家，
 * 调用方拿到的永远是这一局这个 actor 的唯一未完成任务。
 */
export async function ensureDeathTask(
  executor: Executor,
  draft: DeathTaskDraft,
  now: Date = new Date(),
): Promise<DeathTaskRow> {
  const existing = await findActiveDeathTask(executor, draft.gameId, draft.actorId);
  if (existing) {
    return existing;
  }
  try {
    const [row] = await executor
      .insert(deathTasks)
      .values({
        id: randomUUID(),
        gameId: draft.gameId,
        actorId: draft.actorId,
        actorName: draft.actorName,
        stageId: draft.stageId,
        triggerActorId: draft.triggerActorId ?? null,
        triggerActorName: draft.triggerActorName ?? null,
        triggerOrderId: draft.triggerOrderId ?? null,
        triggerRound: draft.triggerRound ?? null,
        triggerActionIndex: draft.triggerActionIndex ?? null,
        cause: draft.cause ?? null,
        status: "pending" satisfies DeathTaskStatus,
        updatedAt: now,
      })
      .returning();
    if (!row) {
      throw new Error("死亡任务插入失败：没有返回行");
    }
    return row;
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }
    const winner = await findActiveDeathTask(executor, draft.gameId, draft.actorId);
    if (winner) {
      return winner;
    }
    throw error;
  }
}

export async function markDeathTaskDeclared(
  executor: Executor,
  taskId: string,
  now: Date = new Date(),
): Promise<DeathTaskRow | undefined> {
  const [row] = await executor
    .update(deathTasks)
    .set({ status: "declared", declaredAt: now, updatedAt: now })
    .where(and(eq(deathTasks.id, taskId), inArray(deathTasks.status, ["pending", "declared"])))
    .returning();
  if (row) {
    return row;
  }
  const [existing] = await executor.select().from(deathTasks).where(eq(deathTasks.id, taskId));
  return existing;
}

export async function markDeathTaskStarted(
  executor: Executor,
  taskId: string,
  jobId?: string,
  now: Date = new Date(),
): Promise<DeathTaskRow | undefined> {
  const [row] = await executor
    .update(deathTasks)
    .set({
      status: "running",
      startedAt: now,
      updatedAt: now,
      ...(jobId === undefined ? {} : { jobId }),
    })
    .where(
      and(
        eq(deathTasks.id, taskId),
        inArray(deathTasks.status, ["pending", "declared", "running"]),
      ),
    )
    .returning();
  return row;
}

/**
 * 收尾完成或失败：done 与 failed 都不再占用「未完成唯一」。
 *
 * `error` 为 null 是 done；非 null 是 failed。外观/掉落失败按设计不重试，
 * 因此 failed 也是终态，重跑要走开发期 `/turns/deaths` 维护入口。
 */
export async function markDeathTaskFinished(
  executor: Executor,
  taskId: string,
  input: { error?: string | null },
  now: Date = new Date(),
): Promise<DeathTaskRow | undefined> {
  const error = input.error ?? null;
  const [row] = await executor
    .update(deathTasks)
    .set({
      status: error === null ? "done" : "failed",
      finishedAt: now,
      updatedAt: now,
      error,
    })
    .where(eq(deathTasks.id, taskId))
    .returning();
  return row;
}

export async function attachDeathTaskJob(
  executor: Executor,
  taskId: string,
  jobId: string,
  now: Date = new Date(),
): Promise<void> {
  await executor.update(deathTasks).set({ jobId, updatedAt: now }).where(eq(deathTasks.id, taskId));
}

export type ListDeathTasksOptions = {
  /** 只列这条行动顺位触发的任务；省略则列全 Game 的任务。 */
  orderId?: string;
  /** 是否包含已完成的 done / failed；控制台默认只看当前顺位，含历史。 */
  includeFinished?: boolean;
  limit?: number;
};

/** 控制台投影：按触发顺序列出死亡任务，最近的在前。 */
export async function listDeathTasks(
  executor: Executor,
  gameId: string,
  options: ListDeathTasksOptions = {},
): Promise<DeathTaskState[]> {
  const conditions = [eq(deathTasks.gameId, gameId)];
  if (options.orderId !== undefined) {
    conditions.push(eq(deathTasks.triggerOrderId, options.orderId));
  }
  if (options.includeFinished === false) {
    conditions.push(inArray(deathTasks.status, [...ACTIVE_STATUSES]));
  }
  const rows = await executor
    .select()
    .from(deathTasks)
    .where(and(...conditions))
    .orderBy(asc(deathTasks.triggerActionIndex), asc(deathTasks.createdAt))
    .limit(options.limit ?? 100);
  return rows.map(deathTaskState);
}

/** 已宣布但还没有作业的任务：只补「宣布后、入队前」断掉的窗口，不重跑已入队的收尾。 */
export async function listDeathTasksAwaitingJob(
  executor: Executor,
  gameId: string,
): Promise<{ id: string; gameId: string; actorId: string; actorName: string }[]> {
  return executor
    .select({
      id: deathTasks.id,
      gameId: deathTasks.gameId,
      actorId: deathTasks.actorId,
      actorName: deathTasks.actorName,
    })
    .from(deathTasks)
    .where(
      and(
        eq(deathTasks.gameId, gameId),
        eq(deathTasks.status, "declared"),
        isNull(deathTasks.jobId),
      ),
    );
}

/** 作业列表用：这一局所有未完成的死亡任务，按触发动作顺序。 */
export async function listActiveDeathTaskActorIds(
  executor: Executor,
  gameId: string,
): Promise<string[]> {
  const rows = await executor
    .select({ actorId: deathTasks.actorId })
    .from(deathTasks)
    .where(and(eq(deathTasks.gameId, gameId), inArray(deathTasks.status, [...ACTIVE_STATUSES])));
  return rows.map((row) => row.actorId);
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if ((error as { code?: unknown }).code === "23505") {
    return true;
  }
  return isUniqueViolation((error as { cause?: unknown }).cause);
}
