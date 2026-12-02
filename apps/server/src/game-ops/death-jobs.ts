/**
 * 死亡收尾作业：宣布之后，把尸体外观与掉落从 action 回合里拆出来。
 *
 * 它不占舞台车道的串行键：同一具尸体的收尾按 actor 串行，多个死者可以并发，
 * 也可以和后续 actor 回合同时跑。死亡事实已经由行动回合同步宣布，本作业只补状态。
 */

import { z } from "zod";
import type { Database } from "../db/pool";
import {
  attachDeathTaskJob,
  findActiveDeathTask,
  markDeathTaskFinished,
  markDeathTaskStarted,
  settleDeathArtifacts,
} from "../game";
import {
  defineJob,
  type JobContext,
  type JobDefinition,
  JobSerializationConflictError,
  type JobSnapshot,
  JobStore,
  toJsonValue,
} from "../jobs";
import type { TurnServices } from "./services";

/** 队列名：死亡收尾在本队列里单独排队。 */
export const DEATH_QUEUE = "deaths";

/** 死亡作业的稳定 kind。 */
export const DEATH_JOB = "turn.death";

const deathPayload = z.object({
  gameId: z.string().trim().min(1),
  actorId: z.string().trim().min(1),
});

export type DeathJobPayload = z.infer<typeof deathPayload>;

export type DeathJobResult = {
  ok: boolean;
};

export type DeathJobDeps = {
  db: () => Database;
  services: () => TurnServices;
};

/** 一个死者一把锁：不同死者可并发，同一具尸体不会重复收尾。 */
export function deathSerializationKey(gameId: string, actorId: string): string {
  return `death:${gameId}:${actorId}`;
}

/** 列表/SSE 按局筛死亡作业时用的前缀。 */
export function deathSerializationKeyPrefix(gameId: string): string {
  return `death:${gameId}:`;
}

export function deathJobDefinition(
  deps: DeathJobDeps,
): JobDefinition<DeathJobPayload, DeathJobResult> {
  return defineJob({
    name: DEATH_JOB,
    payload: deathPayload,
    run: (payload, context) => runDeathTask(deps, payload, context),
  });
}

async function runDeathTask(
  deps: DeathJobDeps,
  payload: DeathJobPayload,
  context: JobContext,
): Promise<DeathJobResult> {
  const db = deps.db();
  const task = await findActiveDeathTask(db, payload.gameId, payload.actorId);
  if (!task) {
    // 已被别的路径收尾，或任务已结束：这不是作业失败。
    return { ok: true };
  }
  const started = await markDeathTaskStarted(db, task.id, context.jobId);
  if (!started) {
    return { ok: true };
  }
  await context.reportProgress("finalizing");
  const services = deps.services();
  try {
    const artifacts = await settleDeathArtifacts(
      db,
      payload.gameId,
      {
        id: task.actorId,
        name: task.actorName,
        stageId: task.stageId,
        isDefaultPlayer: false,
      },
      {
        service: services.inferenceService,
        ...(services.logger === undefined ? {} : { logger: services.logger }),
        cause: task.cause,
      },
    );
    const reasons = [
      artifacts.conditionsFailure,
      artifacts.appearanceFailure,
      artifacts.dropFailure,
    ].filter((reason): reason is string => reason !== undefined);
    const error = reasons.length === 0 ? null : reasons.join("；");
    await markDeathTaskFinished(db, task.id, { error });
    services.logger?.info("死亡收尾完成", {
      gameId: payload.gameId,
      actorId: payload.actorId,
      dropped: artifacts.dropped,
      ...(error === null ? {} : { error }),
    });
    return { ok: error === null };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await markDeathTaskFinished(db, task.id, { error: reason });
    throw error;
  }
}

/**
 * 入队一次死亡收尾；同 actor 已有活跃作业时返回 null（那不是错误）。
 *
 * 任务行上的 `jobId` 只是方便排查；真正的执行状态仍在作业行与任务状态两处各自更新。
 */
export async function enqueueDeathTask(
  db: Database,
  gameId: string,
  actorId: string,
  taskId?: string,
): Promise<JobSnapshot | null> {
  try {
    const job = await new JobStore(db).enqueue({
      kind: DEATH_JOB,
      payload: toJsonValue({ gameId, actorId }, `${DEATH_JOB}.payload`),
      queue: DEATH_QUEUE,
      serializationKey: deathSerializationKey(gameId, actorId),
      maxAttempts: 1,
    });
    if (taskId !== undefined) {
      await attachDeathTaskJob(db, taskId, job.jobId);
    }
    return job;
  } catch (error) {
    if (error instanceof JobSerializationConflictError) {
      return null;
    }
    throw error;
  }
}
