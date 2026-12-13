import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { actors, deathTasks } from "../../db/schema";
import type { DeathTaskState } from "../kernel/types";
import type { Executor } from "./rows";

/**
 * 死亡任务的读写。
 *
 * 宣布（`actors.death_declared_at`）是权威事实，本表只记触发者与收尾进度；
 * 「已宣布、待收尾」是两处的组合，这里不复制一份状态。
 */

export type DeathTaskRow = typeof deathTasks.$inferSelect;

export type DeathTaskDraft = {
  gameId: string;
  actorId: string;
  actorName: string;
  stageId: string;
  triggerActorId?: string | null;
  triggerActorName?: string | null;
  triggerOrderId?: string | null;
  triggerActionIndex?: number | null;
  /** 致死动作种类；情景条件按它还原死因。 */
  cause?: string | null;
};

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
    triggerActionIndex: row.triggerActionIndex,
    cause: row.cause,
    status: row.status,
    finishedAt: row.finishedAt === null ? null : row.finishedAt.toISOString(),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 同一 actor 待收尾的任务；没有就返回 undefined。 */
export async function findPendingDeathTask(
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
        eq(deathTasks.status, "pending"),
      ),
    )
    .limit(1);
  return row;
}

/**
 * 已宣布、待收尾的任务：join 一次 `actors` 读宣布标记。
 * 宣布失败留下的 pending 行读不到，下次扫描会重新认领。
 */
export async function findAnnouncedDeathTask(
  executor: Executor,
  gameId: string,
  actorId: string,
): Promise<DeathTaskRow | undefined> {
  const [row] = await executor
    .select({ task: deathTasks })
    .from(deathTasks)
    .innerJoin(actors, eq(deathTasks.actorId, actors.id))
    .where(
      and(
        eq(deathTasks.gameId, gameId),
        eq(deathTasks.actorId, actorId),
        eq(deathTasks.status, "pending"),
        isNotNull(actors.deathDeclaredAt),
      ),
    )
    .limit(1);
  return row?.task;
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
  const existing = await findPendingDeathTask(executor, draft.gameId, draft.actorId);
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
        triggerActionIndex: draft.triggerActionIndex ?? null,
        cause: draft.cause ?? null,
        status: "pending",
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
    const winner = await findPendingDeathTask(executor, draft.gameId, draft.actorId);
    if (winner) {
      return winner;
    }
    throw error;
  }
}

/**
 * 收尾完成或失败：done 与 failed 都不再占用「同一 actor 一条待收尾」。
 *
 * `error` 为 null 是 done；非 null 是 failed。外观/掉落失败按设计不重试，
 * 因此 failed 也是终态，没有入口会重跑它。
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

export type ListDeathTasksOptions = {
  /** 只列这条行动顺位触发的任务；省略则列全 Game 的任务。 */
  orderId?: string;
  /** 是否包含已完成的 done / failed；控制台默认只看当前顺位，含历史。 */
  includeFinished?: boolean;
  /** 只列已宣布、待收尾的那些；入队用它，宣布失败留下的行读不到。 */
  announcedOnly?: boolean;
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
    conditions.push(eq(deathTasks.status, "pending"));
  }
  if (options.announcedOnly === true) {
    conditions.push(isNotNull(actors.deathDeclaredAt));
  }
  const rows = await executor
    .select({ task: deathTasks })
    .from(deathTasks)
    .innerJoin(actors, eq(deathTasks.actorId, actors.id))
    .where(and(...conditions))
    .orderBy(asc(deathTasks.triggerActionIndex), asc(deathTasks.createdAt))
    .limit(options.limit ?? 100);
  return rows.map((row) => deathTaskState(row.task));
}

/**
 * 复活之后作废这些 actor 的待收尾任务：尸体已经不在了，再收尾就会去写一具活人的外观。
 * 终态记失败并带原因，留痕而不是删行。
 */
export async function failPendingDeathTasks(
  executor: Executor,
  gameId: string,
  actorIds: readonly string[],
  now: Date = new Date(),
): Promise<void> {
  if (actorIds.length === 0) {
    return;
  }
  await executor
    .update(deathTasks)
    .set({ status: "failed", finishedAt: now, updatedAt: now, error: "已复活" })
    .where(
      and(
        eq(deathTasks.gameId, gameId),
        inArray(deathTasks.actorId, [...actorIds]),
        eq(deathTasks.status, "pending"),
      ),
    );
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
