import type { AppearanceOptions } from "../appearance";
import type { MemoryRenderOptions } from "../bypass";

/** 条件推理的依赖：旁路那份依赖，另加这一轮的轮数预算。 */
export type ConditionOptions = MemoryRenderOptions & { maxRounds?: number };

/** 一次条件推理的成果：写下的那段文字，或没生成时的原因。 */
export type ConditionOutcome = {
  ok: boolean;
  /** 没写下时为 null；外观照样渲染，只是没有细节。 */
  text: string | null;
  reason?: string;
};

/** 收尾一具尸体要的依赖：条件推理与外观渲染各自取用。 */
export type CorpseOptions = ConditionOptions & {
  /** 致死方式；脱离行动顺位的死亡为 null。 */
  cause: string | null;
  /** 外观渲染器；不给时用 `service` 造默认 LLM 渲染器。 */
  renderer?: AppearanceOptions["renderer"];
};

/** 一次尸体收尾的产物：两段各自的缺口。 */
export type CorpseOutcome = {
  /** 条件没写下来的原因。 */
  conditionFailure?: string;
  /** 尸体外观没推成的原因。 */
  corpseAppearanceFailure?: string;
};
