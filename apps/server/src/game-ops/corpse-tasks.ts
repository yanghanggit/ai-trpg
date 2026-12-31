import type { Database } from "../db/pool";
import type { CorpseTaskState } from "../game/kernel/corpse-task";
import { listCorpseTasks } from "../game/persistence/corpse-tasks";
import { getGameMeta } from "../game/persistence/games";
import { JobStore } from "../jobs/store";
import type { JobStatus } from "../jobs/types";
import { CORPSE_JOB } from "./corpse-jobs";

/** 一条收尾作业的回执：任务据此看出收尾有没有在跑、为何失败。 */
export type CorpseTaskJobSummary = {
  jobId: string;
  status: JobStatus;
  error: string | null;
  errorCode: string | null;
  attempts: number;
  maxAttempts: number;
  updatedAt: string;
};

export type CorpseTaskView = CorpseTaskState & {
  /** 这条任务被创建之后最近一条 `turn.corpse` 作业；从没入过队为 null。 */
  latestJob: CorpseTaskJobSummary | null;
};

/** 控制面读尸体任务：每条附最近一条收尾作业的状态与失败原因。 */
export async function listCorpseTasksOp(
  db: Database,
  gameRef: string,
): Promise<{ corpseTasks: CorpseTaskView[] }> {
  const game = await getGameMeta(db, gameRef);
  const tasks = await listCorpseTasks(db, game.id);
  const records = await new JobStore(db).listRecords({
    gameId: game.id,
    kinds: [CORPSE_JOB],
    limit: 500,
  });
  const recordsByActor = new Map<string, (typeof records)[number][]>();
  for (const record of records) {
    const payload = record.payload;
    const actorId =
      typeof payload === "object" && payload !== null && !Array.isArray(payload)
        ? (payload as { actorId?: unknown }).actorId
        : undefined;
    if (typeof actorId !== "string") {
      continue;
    }
    const list = recordsByActor.get(actorId);
    if (list === undefined) {
      recordsByActor.set(actorId, [record]);
    } else {
      list.push(record);
    }
  }
  return {
    corpseTasks: tasks.map((task) => {
      const createdAt = new Date(task.createdAt);
      const finishedAt = task.finishedAt === null ? null : new Date(task.finishedAt);
      const record = (recordsByActor.get(task.actorId) ?? []).find(
        (candidate) =>
          candidate.createdAt >= createdAt &&
          (finishedAt === null || candidate.createdAt <= finishedAt),
      );
      return {
        ...task,
        latestJob:
          record === undefined
            ? null
            : {
                jobId: record.jobId,
                status: record.status,
                error: record.error,
                errorCode: record.errorCode,
                attempts: record.attempts,
                maxAttempts: record.maxAttempts,
                updatedAt: record.updatedAt.toISOString(),
              },
      };
    }),
  };
}
