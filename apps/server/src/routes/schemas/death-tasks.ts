import { z } from "zod";
import type { DeathReport, DeathTaskState } from "../../game/kernel/types";

/** 死亡任务投影：控制台读它，不参与「谁该行动」。 */
export const deathTaskSchema = z
  .object({
    id: z.string(),
    gameId: z.string(),
    actorId: z.string(),
    actorName: z.string(),
    stageId: z.string(),
    triggerActorId: z.string().nullable(),
    triggerActorName: z.string().nullable(),
    triggerOrderId: z.string().nullable(),
    triggerActionIndex: z.number().nullable(),
    cause: z.string().nullable(),
    status: z.enum(["pending", "declared", "done", "failed"]),
    declaredAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: "DeathTask" }) satisfies z.ZodType<DeathTaskState>;

export const deathTaskListSchema = z.object({ deaths: z.array(deathTaskSchema) });

/** 一次死亡的报告：宣布那段，加上收尾各段的缺口。没跑收尾就没有 `settlement`。 */
export const deathReportSchema = z
  .object({
    actorName: z.string(),
    declaration: z.object({
      declared: z.boolean(),
      failure: z.string().optional(),
    }),
    settlement: z
      .object({
        conditionsFailure: z.string().optional(),
        appearanceFailure: z.string().optional(),
        dropped: z.array(z.string()),
        dropFailure: z.string().optional(),
      })
      .optional(),
  })
  .meta({ id: "DeathReport" }) satisfies z.ZodType<DeathReport>;
