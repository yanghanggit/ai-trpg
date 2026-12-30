/**
 * 故事总结作业：把多次迭代的 LLM 调用与落盘从请求里拆出来。
 *
 * 作业不等于回合：它不写 clock、不动 version、不落回合账，只在 `var/stories/` 写一份 .md。
 * 结果只回路径与读数，正文在文件里——作业行不是产物的第二份拷贝。
 */

import { z } from "zod";
import type { Database } from "../db/pool";
import { getGameMeta } from "../game/persistence/games";
import { JobCanceledError, JobSerializationConflictError } from "../jobs/errors";
import { toJsonValue } from "../jobs/json";
import { defineJob } from "../jobs/registry";
import { JobStore } from "../jobs/store";
import type { JobContext, JobDefinition, JobSnapshot } from "../jobs/types";
import type { ChatCompletionService } from "../llm/protocol";
import { ChatCompletionRequest } from "../llm/types";
import { storyOp } from "./debug-files";
import type { TurnServices } from "./services";

/** 队列名：故事总结单独排队，不占舞台车道。 */
export const STORY_QUEUE = "stories";

/** 故事总结作业的稳定 kind。 */
export const STORY_JOB = "game.story";

const storyPayload = z.object({
  gameId: z.string().trim().min(1),
});

export type StoryJobPayload = z.infer<typeof storyPayload>;

export type StoryJobResult = {
  ok: boolean;
  /** 落在哪个文件（相对仓库根的路径）。 */
  path?: string;
  iterations?: number;
  memoriesRead?: number;
  eventsRead?: boolean;
};

export type StoryJobDeps = {
  db: () => Database;
  services: () => TurnServices;
};

/** 一局一把锁：同一局不会同时跑两份总结（重跑要先等前一份结束）。 */
export function storySerializationKey(gameId: string): string {
  return `story:${gameId}`;
}

export function storyJobDefinition(
  deps: StoryJobDeps,
): JobDefinition<StoryJobPayload, StoryJobResult> {
  return defineJob({
    name: STORY_JOB,
    queue: STORY_QUEUE,
    payload: storyPayload,
    maxAttempts: 1,
    run: (payload, context) => runStoryJob(deps, payload, context),
  });
}

async function runStoryJob(
  deps: StoryJobDeps,
  payload: StoryJobPayload,
  context: JobContext,
): Promise<StoryJobResult> {
  const db = deps.db();
  const game = await getGameMeta(db, payload.gameId);
  await context.reportProgress("reading");
  const services = deps.services();
  // 取消要真的停：故事只写到内存，最后一步才落盘，所以中断不会留半份。
  const result = await storyOp(db, game.id, {
    ...services,
    service: cancelable(services.service, context.signal),
  });
  await context.reportProgress("dumped");
  return {
    ok: true,
    path: result.path,
    iterations: result.iterations,
    memoriesRead: result.memoriesRead.length,
    eventsRead: result.eventsRead,
  };
}

/**
 * 让模型调用能被取消：每次发请求前看信号，进行中的调用靠 `signal` 真正中断。
 *
 * 与回合作业同一条口径——取消只在「还没写下去」时有意义，故事正好只有最后一步写盘。
 */
function cancelable(service: ChatCompletionService, signal: AbortSignal): ChatCompletionService {
  return {
    async complete(request) {
      if (signal.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new JobCanceledError();
      }
      return service.complete(new ChatCompletionRequest({ ...request, signal }));
    },
  };
}

/** 入队一次故事总结；同一局已有活跃作业时返回 null（那不是错误）。 */
export async function enqueueStoryJob(db: Database, gameId: string): Promise<JobSnapshot | null> {
  try {
    return await new JobStore(db).enqueue({
      kind: STORY_JOB,
      payload: toJsonValue({ gameId }, `${STORY_JOB}.payload`),
      queue: STORY_QUEUE,
      gameId,
      serializationKey: storySerializationKey(gameId),
      maxAttempts: 1,
    });
  } catch (error) {
    if (error instanceof JobSerializationConflictError) {
      return null;
    }
    throw error;
  }
}
