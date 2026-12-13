import type { MemoryRenderOptions } from "../bypass";

/** 条件推理的依赖：旁路那份依赖，另加这一任务的轮数预算。 */
export type ConditionsOptions = MemoryRenderOptions & { maxRounds?: number };

/** 一次条件任务的成果：写下的行，或没生成时的原因。 */
export type ConditionsOutcome = {
  ok: boolean;
  /** 没写下时为 null。 */
  conditionId: string | null;
  reason?: string;
};
