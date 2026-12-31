import { z } from "zod";
import type { CorpseTaskState } from "../../game/kernel/corpse-task";
import type { DeathReport } from "../../game/kernel/death";

/** 尸体任务投影：控制台读它，不参与「谁该行动」。 */
export const corpseTaskSchema = z
  .object({
    id: z.string(),
    gameId: z.string(),
    actorId: z.string(),
    actorName: z.string(),
    stageId: z.string(),
    triggerActorId: z.string().nullable(),
    triggerActorName: z.string().nullable(),
    triggerRoundId: z.string().nullable(),
    triggerActionIndex: z.number().nullable(),
    cause: z.string().nullable(),
    status: z.enum(["pending", "done", "failed"]),
    /** 掉落写进掉落道具的时刻；有值时补跑跳过掉落。 */
    droppedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: "CorpseTask" }) satisfies z.ZodType<CorpseTaskState>;

export const corpseTaskListSchema = z.object({ corpseTasks: z.array(corpseTaskSchema) });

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
        conditionFailure: z.string().optional(),
        corpseAppearanceFailure: z.string().optional(),
        dropped: z.array(z.string()),
        dropFailure: z.string().optional(),
      })
      .optional(),
  })
  .meta({ id: "DeathReport" }) satisfies z.ZodType<DeathReport>;
