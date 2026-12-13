import type { Database } from "../db/pool";
import type { TraceContext } from "../debug/trace";
import type { DeathWorkResult, DropBehavior } from "../game";
import {
  deathFailureText,
  findActiveDeathTask,
  getGameMeta,
  getGameStateSlice,
  listDeathTasks,
  settleDeclaredDeath,
} from "../game";
import type { ChatCompletionService } from "../llm/protocol";
import type { Logger } from "../logging";

/** 控制面读死亡任务：不参与编排，只给控制台看宣布/收尾进度。 */
export async function listDeathTasksOp(
  db: Database,
  gameRef: string,
): Promise<{ deaths: Awaited<ReturnType<typeof listDeathTasks>> }> {
  const state = await getGameStateSlice(db, gameRef);
  return { deaths: await listDeathTasks(db, state.game.id) };
}

export type SettleDeathTaskOptions = {
  /** 收尾要推理；不给就只结束任务行。 */
  service?: ChatCompletionService;
  logger?: Logger;
  trace?: TraceContext;
  /** 掉落实现；不给用 `dropCorpseMaterials`，`null` 关掉。 */
  drop?: DropBehavior | null;
};

export type SettleDeathTaskResult = {
  /** 收尾跑完且三段都没缺。 */
  ok: boolean;
  /** 没有可收尾的任务（已结束，或已由别的路径跑过）。 */
  skipped: boolean;
  /** 收尾产物；`skipped` 时为 undefined。 */
  work?: DeathWorkResult;
  /** 任务行的终态原因；没有失败时为 null。 */
  error: string | null;
};

/**
 * 推进一具已宣布的尸体的收尾：收尾 + 掉落，结束任务行。
 *
 * 作业与直接入口共用这一处；只处理 `declared` 的任务，其余返回 `skipped`。
 */
export async function settleDeathTask(
  db: Database,
  gameRef: string,
  actorId: string,
  options: SettleDeathTaskOptions = {},
): Promise<SettleDeathTaskResult> {
  const game = await getGameMeta(db, gameRef);
  const task = await findActiveDeathTask(db, game.id, actorId);
  if (task === undefined || task.status !== "declared") {
    return { ok: true, skipped: true, error: null };
  }
  const work = await settleDeclaredDeath(
    db,
    game.id,
    task,
    options.service === undefined
      ? null
      : {
          service: options.service,
          cause: task.cause,
          ...(options.logger ? { logger: options.logger } : {}),
          ...(options.trace ? { trace: options.trace } : {}),
          ...(options.drop === undefined ? {} : { drop: options.drop }),
        },
  );
  const error = work === undefined ? null : deathFailureText(work);
  return {
    ok: error === null,
    skipped: false,
    ...(work === undefined ? {} : { work }),
    error,
  };
}
