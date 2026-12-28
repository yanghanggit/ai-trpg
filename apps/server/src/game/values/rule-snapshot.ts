import { resolveGameplayRules } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";

/**
 * 本局冻结的规则快照：规则开关与本次玩法参数。
 *
 * 随命中快照进 trace，回放只读这份快照与代码。唯一生产者是 `resolveRuleSnapshot`；
 * 落账期不许再读 `GAMEPLAY_RULES`，否则回放会跟着当前常量漂移。
 *
 * 默认参数为 0 等于「规则存在但未启用」：不引入额外开关，数值本身就是开关。
 */
export type RuleSnapshot = Readonly<{
  switches: Readonly<GameplayRules>;
  params: Readonly<{
    /** 吸血比例：实际伤害 × 该系数，向下取整；0 = 未启用。 */
    lifestealRate: number;
  }>;
}>;

const DEFAULT_PARAMS: RuleSnapshot["params"] = { lifestealRate: 0 };

export function resolveRuleSnapshot(overrides?: {
  switches?: Partial<GameplayRules>;
  params?: Partial<RuleSnapshot["params"]>;
}): RuleSnapshot {
  const switches: GameplayRules = resolveGameplayRules(overrides?.switches);
  const params: RuleSnapshot["params"] = { ...DEFAULT_PARAMS, ...(overrides?.params ?? {}) };
  return { switches, params };
}
