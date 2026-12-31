import { worldFunctionSpec } from "../world-function-prompts";

/** 词缀判定：一次词缀触发带来了什么后果。 */
export const AFFIXES_SPEC = worldFunctionSpec("affixes", {
  profile: `词缀的理由与后果按这个世界的因果解释：从词缀规则与在场事实出发，把触发写成世界内说得通的变化。可见后果写成旁人看得见的变化，不引入世界前提之外的效果。`,
  constraints: `判定只决定这次动作在这个世界里意味着什么；伤害与减伤的数值由引擎结算。`,
});
