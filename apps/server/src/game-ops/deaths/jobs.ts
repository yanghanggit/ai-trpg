/**
 * 收尾作业：宣布之后，把尸体收尾与掉落从行动回合里拆出来。
 *
 * 按死者串行（`death:<game>:<actor>`），不占舞台车道：多个死者可以并发，
 * 也能与后续 actor 回合同时跑。
 */

import { z } from "zod";
import type { Database } from "../../db/pool";
import { findAnnouncedCorpseTask, getGameMeta, listCorpseTasks } from "../../game";
import {
  defineJob,
  type JobContext,
  type JobDefinition,
  JobSerializationConflictError,
  type JobSnapshot,
  JobStore,
  toJsonValue,
} from "../../jobs";
import type { TurnServices } from "../services";
import { settleCorpseTask } from "./task";

/** 队列名：收尾作业在本队列里单独排队。 */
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

export function deathJobDefinition(
  deps: DeathJobDeps,
): JobDefinition<DeathJobPayload, DeathJobResult> {
  return defineJob({
    name: DEATH_JOB,
    payload: deathPayload,
    run: (payload, context) => runDeathJob(deps, payload, context),
  });
}

async function runDeathJob(
  deps: DeathJobDeps,
  payload: DeathJobPayload,
  context: JobContext,
): Promise<DeathJobResult> {
  const db = deps.db();
  await context.reportProgress("finalizing");
  const services = deps.services();
  const task = await findAnnouncedCorpseTask(db, payload.gameId, payload.actorId);
  if (task === undefined) {
    // 已被别的路径收尾，或任务已结束：这不是作业失败。
    return { ok: true };
  }
  const settled = await settleCorpseTask(
    db,
    payload.gameId,
    { id: task.id, actorName: task.actorName, cause: task.cause },
    {
      service: services.inferenceService,
      ...(services.logger === undefined ? {} : { logger: services.logger }),
      drop: services.drop,
    },
  );
  services.logger?.info("收尾作业完成", {
    gameId: payload.gameId,
    actorId: payload.actorId,
    dropped: settled.work?.dropped ?? [],
    ...(settled.error === null ? {} : { error: settled.error }),
  });
  return { ok: settled.error === null };
}

/** 入队一次收尾作业；同 actor 已有活跃作业时返回 null（那不是错误）。 */
export async function enqueueDeathJob(
  db: Database,
  gameId: string,
  actorId: string,
): Promise<JobSnapshot | null> {
  try {
    return await new JobStore(db).enqueue({
      kind: DEATH_JOB,
      payload: toJsonValue({ gameId, actorId }, `${DEATH_JOB}.payload`),
      queue: DEATH_QUEUE,
      gameId,
      serializationKey: deathSerializationKey(gameId, actorId),
      maxAttempts: 1,
    });
  } catch (error) {
    if (error instanceof JobSerializationConflictError) {
      return null;
    }
    throw error;
  }
}

/**
 * 入队已宣布的收尾：一个死者一个作业，`actors` 空表示这一局所有人。
 *
 * 入过队的不再推——收尾至多一次，作业失败也不重跑。返回真正新入队的那些。
 */
export async function enqueueCorpseTasks(
  db: Database,
  gameRef: string,
  actors: readonly string[] = [],
): Promise<JobSnapshot[]> {
  const game = await getGameMeta(db, gameRef);
  const wanted = new Set(actors);
  const queued = new Set(
    (await new JobStore(db).listRecords({ gameId: game.id, kinds: [DEATH_JOB] })).map(
      (record) => record.serializationKey,
    ),
  );
  const jobs: JobSnapshot[] = [];
  const tasks = await listCorpseTasks(db, game.id, { includeFinished: false, announcedOnly: true });
  for (const task of tasks) {
    if (wanted.size > 0 && !wanted.has(task.actorName)) {
      continue;
    }
    if (queued.has(deathSerializationKey(game.id, task.actorId))) {
      continue;
    }
    const job = await enqueueDeathJob(db, game.id, task.actorId);
    if (job !== null) {
      jobs.push(job);
    }
  }
  return jobs;
}
