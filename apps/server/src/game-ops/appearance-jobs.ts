/**
 * 外观重推作业：只服务开发期维护性批量重推（正式客户端不调用），不接管换装动作的即时外观更新。
 *
 * 换装外观是动作的可见结果，仍在 action 回合里同步完成；这里把维护入口的
 * 一批 actor 拆成 per-actor 作业，让批量重推不占请求、可并发、失败各自可见。
 */

import { z } from "zod";
import type { Database } from "../db/pool";
import { findActorByName } from "../game/actor-state/locate";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import { getGameMeta } from "../game/persistence/games";
import { JobSerializationConflictError } from "../jobs/errors";
import { toJsonValue } from "../jobs/json";
import { defineJob } from "../jobs/registry";
import { JobStore } from "../jobs/store";
import type { JobContext, JobDefinition, JobSnapshot } from "../jobs/types";
import { advanceAppearance } from "./appearance";
import { cancelWindow } from "./cancel";
import type { TurnServices } from "./services";

/** 队列名：外观重推单独排队，不和行动回合争舞台车道锁。 */
export const APPEARANCE_QUEUE = "appearances";

/** 外观重推作业的稳定 kind。 */
export const APPEARANCE_JOB = "turn.appearance";

const appearancePayload = z.object({
  gameId: z.string().trim().min(1),
  actorId: z.string().trim().min(1),
  actorName: z.string().trim().min(1),
});

export type AppearanceJobPayload = z.infer<typeof appearancePayload>;

export type AppearanceJobResult = {
  ok: boolean;
  error?: string;
};

export type AppearanceJobDeps = {
  db: () => Database;
  services: () => TurnServices;
};

/** 一个 actor 一把锁：维护名单里的不同角色可并发，同一角色不会重入。 */
export function appearanceSerializationKey(gameId: string, actorId: string): string {
  return `appearance:${gameId}:${actorId}`;
}

export function appearanceJobDefinition(
  deps: AppearanceJobDeps,
): JobDefinition<AppearanceJobPayload, AppearanceJobResult> {
  return defineJob({
    name: APPEARANCE_JOB,
    queue: APPEARANCE_QUEUE,
    payload: appearancePayload,
    run: (payload, context) => runAppearanceJob(deps, payload, context),
  });
}

async function runAppearanceJob(
  deps: AppearanceJobDeps,
  payload: AppearanceJobPayload,
  context: JobContext,
): Promise<AppearanceJobResult> {
  await context.reportProgress("finalizing");
  const db = deps.db();
  const state = await getGameStateSlice(db, payload.gameId);
  const actor = state.world.stages
    .flatMap((stage) => stage.actors)
    .find((candidate) => candidate.id === payload.actorId);
  if (!actor) {
    throw new GameError("not_found", `actor 不存在: ${payload.actorId}`);
  }
  const services = deps.services();
  const window = cancelWindow(context);
  await window.recheck();
  const { results } = await advanceAppearance(
    db,
    payload.gameId,
    { actors: [actor.name] },
    {
      service: window.wrap(services.service),
      ...(services.logger === undefined ? {} : { logger: services.logger }),
    },
  );
  // 写完了：确认没被撤再关窗，晚到的取消不再改判。
  window.throwIfCanceled();
  window.close();
  const result = results[0];
  return {
    ok: result?.ok ?? false,
    ...(result?.reason === undefined ? {} : { error: result.reason }),
  };
}

/**
 * 入队一个 actor 的外观重推。
 *
 * 入队时把名字解析成实体，串行键用 id，避免同名影响锁；
 * 作业执行仍按解析后的名字重读当前状态。
 */
export async function enqueueAppearanceJob(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<JobSnapshot> {
  const game = await getGameMeta(db, gameRef);
  if (game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${game.status}`);
  }
  const state = await getGameStateSlice(db, game.id);
  const actor = findActorByName(state, actorRef).actor;
  const payload = appearancePayload.parse({
    gameId: game.id,
    actorId: actor.id,
    actorName: actor.name,
  });
  try {
    return await new JobStore(db).enqueue({
      kind: APPEARANCE_JOB,
      payload: toJsonValue(payload, `${APPEARANCE_JOB}.payload`),
      queue: APPEARANCE_QUEUE,
      gameId: game.id,
      serializationKey: appearanceSerializationKey(game.id, actor.id),
      maxAttempts: 1,
    });
  } catch (error) {
    if (error instanceof JobSerializationConflictError) {
      throw new GameError("invalid_state", `${actor.name} 的外观重推已在跑，等它结束后再入队`);
    }
    throw error;
  }
}

/** 批量入口：去重后逐 actor 入队；重复名字只留一个。 */
export async function enqueueAppearanceJobs(
  db: Database,
  gameRef: string,
  actors: readonly string[],
): Promise<JobSnapshot[]> {
  const seen = new Set<string>();
  const jobs: JobSnapshot[] = [];
  for (const actorRef of actors) {
    if (seen.has(actorRef)) {
      continue;
    }
    seen.add(actorRef);
    jobs.push(await enqueueAppearanceJob(db, gameRef, actorRef));
  }
  return jobs;
}
