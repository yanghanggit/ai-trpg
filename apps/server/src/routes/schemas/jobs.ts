/**
 * 作业的线上契约：`JobView` 的逐个字段。
 *
 * 形状的源在 `game-ops/jobs` 与 `jobs/types`，这里只负责序列化与文档；
 * `satisfies` 让引擎加字段或改可空性时这里编译不过，而不是等客户端拿到一个它不认识的 JSON。
 */

import { z } from "zod";
import type { JobResult, JobView } from "../../game-ops/jobs";
import { JOB_STATUSES, type JobProgress } from "../../jobs/types";
import { gameProbeSchema } from "./memory";

const jobProgressSchema = z
  .object({
    step: z.string(),
    detail: z.string().optional(),
  })
  .meta({ id: "JobProgress" }) satisfies z.ZodType<JobProgress>;

const jobResultSchema = z
  .object({
    ok: z.boolean(),
    messageCursor: z.number().optional(),
    actions: z.array(z.string()).optional(),
    needsStage: z.boolean().optional(),
    stage: z.object({ id: z.string(), name: z.string() }).optional(),
    loopSuccess: z.boolean().optional(),
    dialogueBlocked: z
      .object({
        reason: z.string(),
        categories: z.array(z.string()),
        failureKind: z.string().optional(),
        auditId: z.string().optional(),
      })
      .optional(),
    planId: z.string().optional(),
    /** 落账成功但落账之后的结算没做完：缺的是哪一段、为什么。 */
    incomplete: z
      .object({
        appearance: z.string().optional(),
        deathScan: z.string().optional(),
        statusEffects: z.string().optional(),
        statusEffectSettlement: z.string().optional(),
      })
      .optional(),
    /** 探针的回答；只有 `game.probe` 填。 */
    probe: gameProbeSchema.optional(),
    /** 记忆压缩的逐条读数；只有 `game.compact` 填。 */
    compacted: z
      .array(
        z.object({
          ownerType: z.enum(["actor", "stage", "world"]),
          ownerName: z.string(),
          skipped: z.boolean(),
          reason: z.string().optional(),
          contextUsageRatio: z.number(),
          beforeMessages: z.number(),
          afterMessages: z.number(),
          pinnedCount: z.number().optional(),
        }),
      )
      .optional(),
    /** 本局回顾落盘的位置与读数；其它作业不填。 */
    path: z.string().optional(),
    iterations: z.number().optional(),
    memoriesRead: z.number().optional(),
    eventsRead: z.boolean().optional(),
  })
  .meta({ id: "JobResult" }) satisfies z.ZodType<JobResult>;

/** 一条作业：状态、失败原因与结果摘要；payload 与租约字段不外露。 */
export const jobSchema = z
  .object({
    jobId: z.string(),
    kind: z.string(),
    queue: z.string(),
    status: z.enum(JOB_STATUSES),
    serializationKey: z.string().nullable(),
    attempts: z.number(),
    maxAttempts: z.number(),
    error: z.string().nullable(),
    errorCode: z.string().nullable(),
    progress: jobProgressSchema.nullable(),
    /** 是否已请求取消：执行中的作业会在下一个检查点停下。 */
    cancelRequested: z.boolean(),
    runAt: z.string(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    result: jobResultSchema.nullable(),
  })
  .meta({ id: "Job" }) satisfies z.ZodType<JobView>;

/** 作业总览的一行：作业本身 + 它属于哪一局（局被删了就是 null）。 */
export const jobOverviewEntrySchema = z
  .object({
    game: z.object({ id: z.string(), slug: z.string(), name: z.string() }).nullable(),
    job: jobSchema,
  })
  .meta({ id: "JobOverviewEntry" });

export const jobsOverviewSchema = z
  .object({ jobs: z.array(jobOverviewEntrySchema) })
  .meta({ id: "JobsOverview" });
