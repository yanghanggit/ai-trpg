import type { ConditionLife } from "../../persistence/conditions";
import type { MemoryRenderOptions } from "../bypass";

/** 条件推理的依赖：旁路那份依赖，另加这一任务的轮数预算。 */
export type ConditionsOptions = MemoryRenderOptions & { maxRounds?: number };

/**
 * 一次条件任务的输入：任务文本、致死方式与审计标签。
 *
 * 任务文本由业务给（死亡在 `agents/death/`），`cause` 同时进输入哈希与审计快照，
 * `label` 只用于审计里的任务名。
 */
export type ConditionsTask = {
  inputMessage: string;
  /** 这次条件属于哪种生命状态；外观 key 按它区分，兜底行也按它去重。 */
  life: ConditionLife;
  /** 致死方式枚举；活着为 null。 */
  cause: string | null;
  label: string;
};

/** 一次条件任务的成果：写下的行、是否命中缓存，或没生成时的原因。 */
export type ConditionsOutcome = {
  ok: boolean;
  conditionId: string;
  /** 输入没变，直接复用了当前行。 */
  reused: boolean;
  reason?: string;
};
