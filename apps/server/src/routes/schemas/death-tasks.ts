import { z } from "zod";
import type { DeathTaskState } from "../../game/kernel/types";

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
    triggerRound: z.number().nullable(),
    triggerActionIndex: z.number().nullable(),
    status: z.enum(["pending", "declared", "running", "done", "failed"]),
    declaredAt: z.string().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: "DeathTask" }) satisfies z.ZodType<DeathTaskState>;

export const deathTaskListSchema = z.object({ deaths: z.array(deathTaskSchema) });
