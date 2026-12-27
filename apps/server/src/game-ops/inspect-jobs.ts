/**
 * 排查作业：探针与记忆压缩从请求里拆出来。
 *
 * 两者都要推理；结果只回读数，探针的回答之外不搬正文——摘要写给记忆，不写给作业行。
 */

import { z } from "zod";
import type { Database } from "../db/pool";
import type { CompactMemoryResult } from "../game/agents/compact/types";
import type { ProbeResult } from "../game/agents/probe/types";
import { GameError } from "../game/errors";
import { JobSerializationConflictError } from "../jobs/errors";
import { toJsonValue } from "../jobs/json";
import { defineJob } from "../jobs/registry";
import { JobStore } from "../jobs/store";
import type { JobDefinition, JobSnapshot } from "../jobs/types";
import { cancelWindow } from "./cancel";
import { type CompactQuery, compactOp, probeOp } from "./inspect";
import type { TurnServices } from "./services";

/** 队列名：探针与压缩各排各的，不占舞台车道。 */
export const PROBE_QUEUE = "probes";
export const COMPACT_QUEUE = "compacts";

export const PROBE_JOB = "game.probe";
export const COMPACT_JOB = "game.compact";

const probeOwner = z.union([
  z.object({ owner: z.literal("world") }),
  z.object({ owner: z.enum(["actor", "stage"]), name: z.string().trim().min(1) }),
]);

const probePayload = z.object({
  gameId: z.string().trim().min(1),
  message: z.string().trim().min(1),
  owner: probeOwner,
});

const compactPayload = z.object({
  gameId: z.string().trim().min(1),
  query: z.union([
    z.object({
      owner: z.enum(["actor", "stage"]),
      name: z.string().trim().min(1),
      minRatio: z.number().optional(),
    }),
    z.object({ owner: z.enum(["world", "all"]), minRatio: z.number().optional() }),
  ]),
});

export type ProbeJobPayload = z.infer<typeof probePayload>;
export type CompactJobPayload = z.infer<typeof compactPayload>;

/** 压缩的一条读数：摘要正文留在记忆里，不复制到作业行。 */
export type CompactReadout = Omit<CompactMemoryResult, "summary">;

export type ProbeJobResult = {
  ok: boolean;
  probe?: ProbeResult;
};

export type CompactJobResult = {
  ok: boolean;
  compacted?: CompactReadout[];
};

export type InspectJobDeps = {
  db: () => Database;
  services: () => TurnServices;
};

export function probeJobDefinition(
  deps: InspectJobDeps,
): JobDefinition<ProbeJobPayload, ProbeJobResult> {
  return defineJob({
    name: PROBE_JOB,
    queue: PROBE_QUEUE,
    payload: probePayload,
    maxAttempts: 1,
    run: async (payload, context) => {
      const window = cancelWindow(context);
      const { service } = deps.services();
      const probe = await probeOp(
        deps.db(),
        payload.gameId,
        { message: payload.message, owner: payload.owner },
        { service: window.wrap(service) },
      );
      return { ok: true, probe };
    },
  });
}

export function compactJobDefinition(
  deps: InspectJobDeps,
): JobDefinition<CompactJobPayload, CompactJobResult> {
  return defineJob({
    name: COMPACT_JOB,
    queue: COMPACT_QUEUE,
    payload: compactPayload,
    maxAttempts: 1,
    run: async (payload, context) => {
      await context.reportProgress("compacting");
      const window = cancelWindow(context);
      const { service } = deps.services();
      const { results } = await compactOp(deps.db(), payload.gameId, payload.query, {
        service: window.wrap(service),
      });
      // 压缩已写进记忆：关窗，晚到的取消不再改判。
      window.throwIfCanceled();
      window.close();
      return { ok: true, compacted: results.map(readoutOf) };
    },
  });
}

function readoutOf(result: CompactMemoryResult): CompactReadout {
  const { summary: _summary, ...readout } = result;
  return readout;
}

/** 入队一次探针：只读，不需要串行键。 */
export async function enqueueProbeJob(
  db: Database,
  gameId: string,
  input: { message: string; owner: ProbeJobPayload["owner"] },
): Promise<JobSnapshot> {
  return new JobStore(db).enqueue({
    kind: PROBE_JOB,
    payload: toJsonValue(probePayload.parse({ gameId, ...input }), `${PROBE_JOB}.payload`),
    queue: PROBE_QUEUE,
    gameId,
    maxAttempts: 1,
  });
}

/** 入队一次记忆压缩：一局一把锁，同一时刻只压一份。 */
export async function enqueueCompactJob(
  db: Database,
  gameId: string,
  query: CompactQuery,
): Promise<JobSnapshot> {
  try {
    return await new JobStore(db).enqueue({
      kind: COMPACT_JOB,
      payload: toJsonValue(compactPayload.parse({ gameId, query }), `${COMPACT_JOB}.payload`),
      queue: COMPACT_QUEUE,
      gameId,
      serializationKey: `compact:${gameId}`,
      maxAttempts: 1,
    });
  } catch (error) {
    if (error instanceof JobSerializationConflictError) {
      throw new GameError("invalid_state", "这一局已有压缩在跑，等它结束后再入队");
    }
    throw error;
  }
}
