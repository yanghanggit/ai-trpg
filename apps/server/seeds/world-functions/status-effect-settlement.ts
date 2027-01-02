import { worldFunctionSpec } from "../world-function-prompts";

/** 状态效果结算：按每条状态效果自己的规则文本，判定它这一回合是否离场。 */
export const STATUS_EFFECT_SETTLEMENT_SPEC = worldFunctionSpec("statusEffectSettlement", {
  profile: `按每条状态效果自己的规则文本判定它此刻是否离场：同义与上下位都算，但不加文本里没有的条件。这些是外挂状态，不是这个人的天性——只落它们自己的规则，文本说它顶掉什么就顶掉什么，不顺手替他写人物设定。`,
  constraints: `时长与数值的后果由引擎先算完并提交：不改时长、不改属性、不判数值，只判去留。

判定不成立就什么都不做，不替角色做决定，也不评价角色。只输出工具调用，不写正文。`,
});
