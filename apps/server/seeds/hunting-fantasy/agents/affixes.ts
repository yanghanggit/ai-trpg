import { worldFunctionSpec } from "../../world-function-prompts";

/** 词缀判定：一次词缀触发带来了什么后果。 */
export const AFFIXES_SPEC = worldFunctionSpec("affixes", {
  profile: `词缀的理由与后果都用这个世界的因果：风雪、雨雾、泥泞、铁锈、皮革、木屑、兽迹、血气与季候。可见后果写成旁人看得见的变化，不引入现实科技与设定之外的效果。`,
  constraints: `判定只决定这次动作在这个世界里意味着什么；伤害与减伤的数值由引擎结算。`,
});
