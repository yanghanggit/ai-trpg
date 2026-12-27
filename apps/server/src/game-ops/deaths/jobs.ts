/**
 * 收尾作业：宣布之后，把尸体收尾与掉落从行动回合里拆出来。
 *
 * 按尸体串行（`corpse:<game>:<actor>`），不占舞台车道：多个死者可以并发，
 * 也能与后续 actor 回合同时跑。
 */

import { z } from "zod";
import type { Database } from "../../db/pool";
import {
  findAnnouncedCorpseTask,
  listCorpseTasks,
  markCorpseTaskFinished,
} from "../../game/persistence/corpse-tasks";
import { getGameMeta } from "../../game/persistence/games";
import { JobCanceledError, JobSerializationConflictError } from "../../jobs/errors";
import { toJsonValue } from "../../jobs/json";
import { defineJob } from "../../jobs/registry";
import { JobStore } from "../../jobs/store";
import {
  ACTIVE_JOB_STATUSES,
  type JobContext,
  type JobDefinition,
  type JobSnapshot,
} from "../../jobs/types";
import type { Logger } from "../../logging";
import { cancelWindow } from "../cancel";
import type { TurnServices } from "../services";
import { type CorpseSettlement, corpseFailureText } from "./report";
import { settleCorpsePhases } from "./task";

/** 队列名：收尾作业在本队列里单独排队。 */
export const CORPSE_QUEUE = "corpses";

/** 尸体收尾作业的稳定 kind。 */
export const CORPSE_JOB = "turn.corpse";

const corpsePayload = z.object({
  gameId: z.string().trim().min(1),
  actorId: z.string().trim().min(1),
});

export type CorpseJobPayload = z.infer<typeof corpsePayload>;

export type CorpseJobResult = {
  ok: boolean;
};

export type CorpseJobDeps = {
  db: () => Database;
  services: () => TurnServices;
};

/** 一个死者一把锁：不同死者可并发，同一具尸体不会重复收尾。 */
export function corpseSerializationKey(gameId: string, actorId: string): string {
  return `corpse:${gameId}:${actorId}`;
}

export function corpseJobDefinition(
  deps: CorpseJobDeps,
): JobDefinition<CorpseJobPayload, CorpseJobResult> {
  return defineJob({
    name: CORPSE_JOB,
    queue: CORPSE_QUEUE,
    payload: corpsePayload,
    run: (payload, context) => runCorpseJob(deps, payload, context),
  });
}

async function runCorpseJob(
  deps: CorpseJobDeps,
  payload: CorpseJobPayload,
  context: JobContext,
): Promise<CorpseJobResult> {
  const db = deps.db();
  await context.reportProgress("finalizing");
  const services = deps.services();
  const task = await findAnnouncedCorpseTask(db, payload.gameId, payload.actorId);
  if (task === undefined) {
    // 已被别的路径收尾，或任务已结束：这不是作业失败。
    return { ok: true };
  }
  const window = cancelWindow(context);
  await window.recheck();
  let settlement: CorpseSettlement;
  try {
    settlement = await settleCorpsePhases(
      db,
      payload.gameId,
      task,
      window.wrap(services.inferenceService),
      {
        ...(services.logger === undefined ? {} : { logger: services.logger }),
        drop: services.drop,
        checkCancel: window.throwIfCanceled,
      },
    );
  } catch (error) {
    if (error instanceof JobCanceledError) {
      // 取消就是放弃这次收尾：留终态，别留一行没人推的待收尾。
      await markCorpseTaskFinished(db, task.id, { error: "已取消" });
    }
    throw error;
  }
  const error = corpseFailureText(settlement);
  await markCorpseTaskFinished(db, task.id, { error });
  services.logger?.info("收尾作业完成", {
    gameId: payload.gameId,
    actorId: payload.actorId,
    dropped: settlement.dropped,
    ...(error === null ? {} : { error }),
  });
  return { ok: error === null };
}

/** 入队一次收尾作业；同 actor 已有活跃作业时返回 null（那不是错误）。 */
export async function enqueueCorpseJob(
  db: Database,
  gameId: string,
  actorId: string,
): Promise<JobSnapshot | null> {
  try {
    return await new JobStore(db).enqueue({
      kind: CORPSE_JOB,
      payload: toJsonValue({ gameId, actorId }, `${CORPSE_JOB}.payload`),
      queue: CORPSE_QUEUE,
      gameId,
      serializationKey: corpseSerializationKey(gameId, actorId),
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
 * 入队待收尾的尸体，失败只记一行 warn 并返回空表。
 *
 * 调用点通常在回合落账之后：入队失败不该把已经发生的回合作废。
 */
export async function tryEnqueueCorpseTasks(
  db: Database,
  gameId: string,
  logger?: Logger,
): Promise<JobSnapshot[]> {
  try {
    const jobs = await enqueueCorpseTasks(db, gameId);
    if (jobs.length > 0) {
      logger?.info("收尾作业已入队", { gameId, count: jobs.length });
    }
    return jobs;
  } catch (error) {
    logger?.warn("收尾作业入队失败", error);
    return [];
  }
}

/**
 * 入队已宣布的收尾：一个死者一个作业，`actors` 空表示这一局所有人。
 *
 * 已有活跃作业的跳过；撤销或失败的作业不挡补跑。返回真正新入队的那些。
 */
export async function enqueueCorpseTasks(
  db: Database,
  gameRef: string,
  actors: readonly string[] = [],
): Promise<JobSnapshot[]> {
  const game = await getGameMeta(db, gameRef);
  const wanted = new Set(actors);
  const queued = new Set(
    (
      await new JobStore(db).listRecords({
        gameId: game.id,
        kinds: [CORPSE_JOB],
        statuses: [...ACTIVE_JOB_STATUSES],
      })
    ).map((record) => record.serializationKey),
  );
  const jobs: JobSnapshot[] = [];
  const tasks = await listCorpseTasks(db, game.id, { includeFinished: false, announcedOnly: true });
  for (const task of tasks) {
    if (wanted.size > 0 && !wanted.has(task.actorName)) {
      continue;
    }
    if (queued.has(corpseSerializationKey(game.id, task.actorId))) {
      continue;
    }
    const job = await enqueueCorpseJob(db, game.id, task.actorId);
    if (job !== null) {
      jobs.push(job);
    }
  }
  return jobs;
}
