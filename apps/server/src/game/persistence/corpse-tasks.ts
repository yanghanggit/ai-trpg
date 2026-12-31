import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { actors, corpseTasks } from "../../db/schema";
import type { CorpseTaskState } from "../kernel/corpse-task";
import type { Executor } from "./rows";

/**
 * 尸体任务的读写。
 *
 * 宣布（`actors.death_declared_at`）是权威事实，本表只记触发者与收尾进度；
 * 「已宣布、待收尾」是两处的组合，这里不复制一份状态。
 */

export type CorpseTaskRow = typeof corpseTasks.$inferSelect;

export type CorpseTaskDraft = {
  gameId: string;
  actorId: string;
  actorName: string;
  stageId: string;
  triggerActorId?: string | null;
  triggerActorName?: string | null;
  triggerRoundId?: string | null;
  triggerActionIndex?: number | null;
  /** 致死动作种类；情景条件按它还原死因。 */
  cause?: string | null;
};

export function corpseTaskState(row: CorpseTaskRow): CorpseTaskState {
  return {
    id: row.id,
    gameId: row.gameId,
    actorId: row.actorId,
    actorName: row.actorName,
    stageId: row.stageId,
    triggerActorId: row.triggerActorId,
    triggerActorName: row.triggerActorName,
    triggerRoundId: row.triggerRoundId,
    triggerActionIndex: row.triggerActionIndex,
    cause: row.cause,
    status: row.status,
    droppedAt: row.droppedAt === null ? null : row.droppedAt.toISOString(),
    finishedAt: row.finishedAt === null ? null : row.finishedAt.toISOString(),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 同一 actor 待收尾的任务；没有就返回 undefined。 */
async function findPendingCorpseTask(
  executor: Executor,
  gameId: string,
  actorId: string,
): Promise<CorpseTaskRow | undefined> {
  const [row] = await executor
    .select()
    .from(corpseTasks)
    .where(
      and(
        eq(corpseTasks.gameId, gameId),
        eq(corpseTasks.actorId, actorId),
        eq(corpseTasks.status, "pending"),
      ),
    )
    .limit(1);
  return row;
}

/** 这个 actor 是否有待收尾任务；搜刮据此等尸体收尾先完成。 */
export async function hasPendingCorpseTask(executor: Executor, actorId: string): Promise<boolean> {
  const [row] = await executor
    .select({ id: corpseTasks.id })
    .from(corpseTasks)
    .where(and(eq(corpseTasks.actorId, actorId), eq(corpseTasks.status, "pending")))
    .limit(1);
  return row !== undefined;
}

/**
 * 已宣布、待收尾的任务：join 一次 `actors` 读宣布标记。
 * 宣布失败留下的 pending 行读不到，下次扫描会重新认领。
 */
export async function findAnnouncedCorpseTask(
  executor: Executor,
  gameId: string,
  actorId: string,
): Promise<CorpseTaskState | undefined> {
  const [row] = await executor
    .select({ task: corpseTasks })
    .from(corpseTasks)
    .innerJoin(actors, eq(corpseTasks.actorId, actors.id))
    .where(
      and(
        eq(corpseTasks.gameId, gameId),
        eq(corpseTasks.actorId, actorId),
        eq(corpseTasks.status, "pending"),
        isNotNull(actors.deathDeclaredAt),
      ),
    )
    .limit(1);
  return row === undefined ? undefined : corpseTaskState(row.task);
}

/**
 * 确保一次死亡有任务：已有未完成任务就复用，没有再插入。
 *
 * 并发插入由 `corpse_tasks_pending_actor_unique` 兜住；冲突时回读赢家，
 * 调用方拿到的永远是这一局这个 actor 的唯一未完成任务。
 */
export async function ensureCorpseTask(
  executor: Executor,
  draft: CorpseTaskDraft,
  now: Date = new Date(),
): Promise<CorpseTaskRow> {
  const existing = await findPendingCorpseTask(executor, draft.gameId, draft.actorId);
  if (existing) {
    return existing;
  }
  try {
    const [row] = await executor
      .insert(corpseTasks)
      .values({
        id: randomUUID(),
        gameId: draft.gameId,
        actorId: draft.actorId,
        actorName: draft.actorName,
        stageId: draft.stageId,
        triggerActorId: draft.triggerActorId ?? null,
        triggerActorName: draft.triggerActorName ?? null,
        triggerRoundId: draft.triggerRoundId ?? null,
        triggerActionIndex: draft.triggerActionIndex ?? null,
        cause: draft.cause ?? null,
        status: "pending",
        updatedAt: now,
      })
      .returning();
    if (!row) {
      throw new Error("尸体任务插入失败：没有返回行");
    }
    return row;
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }
    const winner = await findPendingCorpseTask(executor, draft.gameId, draft.actorId);
    if (winner) {
      return winner;
    }
    throw error;
  }
}

/**
 * 认领掉落：命中返回 true。与材料同一次事务，补跑据此跳过。
 */
export async function markCorpseTaskDropped(
  executor: Executor,
  taskId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const claimed = await executor
    .update(corpseTasks)
    .set({ droppedAt: now, updatedAt: now })
    .where(and(eq(corpseTasks.id, taskId), isNull(corpseTasks.droppedAt)))
    .returning({ id: corpseTasks.id });
  return claimed.length > 0;
}

/**
 * 收尾完成或失败：done 与 failed 都不再占用「同一 actor 一条待收尾」。
 *
 * `error` 为 null 是 done；非 null 是 failed。外观/掉落失败按设计不重试，
 * 因此 failed 也是终态，没有入口会重跑它。
 */
export async function markCorpseTaskFinished(
  executor: Executor,
  taskId: string,
  input: { error?: string | null },
  now: Date = new Date(),
): Promise<CorpseTaskRow | undefined> {
  const error = input.error ?? null;
  const [row] = await executor
    .update(corpseTasks)
    .set({
      status: error === null ? "done" : "failed",
      finishedAt: now,
      updatedAt: now,
      error,
    })
    .where(eq(corpseTasks.id, taskId))
    .returning();
  return row;
}

export type ListCorpseTasksOptions = {
  /** 是否包含已完成的 done / failed；要收尾的入口传 false。 */
  includeFinished?: boolean;
  /** 只列已宣布、待收尾的那些；入队用它，宣布失败留下的行读不到。 */
  announcedOnly?: boolean;
  /** 控制台分页用；省略就是全部——入队与补跑要扫全，截断会静默漏。 */
  limit?: number;
};

/** 维护视图：按触发顺序列出这局的尸体任务，最近的在前。 */
export async function listCorpseTasks(
  executor: Executor,
  gameId: string,
  options: ListCorpseTasksOptions = {},
): Promise<CorpseTaskState[]> {
  const conditions = [eq(corpseTasks.gameId, gameId)];
  if (options.includeFinished === false) {
    conditions.push(eq(corpseTasks.status, "pending"));
  }
  if (options.announcedOnly === true) {
    conditions.push(isNotNull(actors.deathDeclaredAt));
  }
  const query = executor
    .select({ task: corpseTasks })
    .from(corpseTasks)
    .innerJoin(actors, eq(corpseTasks.actorId, actors.id))
    .where(and(...conditions))
    .orderBy(asc(corpseTasks.triggerActionIndex), asc(corpseTasks.createdAt));
  const rows = await (options.limit === undefined ? query : query.limit(options.limit));
  return rows.map((row) => corpseTaskState(row.task));
}

/**
 * 复活之后作废这些 actor 的待收尾任务：尸体已经不在了，再收尾就会去写一具活人的外观。
 * 终态记失败并带原因，留痕而不是删行。
 */
export async function failPendingCorpseTasks(
  executor: Executor,
  gameId: string,
  actorIds: readonly string[],
  now: Date = new Date(),
): Promise<void> {
  if (actorIds.length === 0) {
    return;
  }
  await executor
    .update(corpseTasks)
    .set({ status: "failed", finishedAt: now, updatedAt: now, error: "已复活" })
    .where(
      and(
        eq(corpseTasks.gameId, gameId),
        inArray(corpseTasks.actorId, [...actorIds]),
        eq(corpseTasks.status, "pending"),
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
