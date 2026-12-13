import type { ActorState, ConditionState, StageState } from "../../kernel/types";
import { DROP_TOOL_NAMES } from "./tool";

/**
 * 掉落推理的输入：形态、情景条件与所在舞台。
 * 宪法与过往由旁路从死者记忆取，这里只补当下状态。
 */
export function buildDropInput(
  actor: ActorState,
  conditions: ConditionState,
  stage: StageState,
): string {
  return `# 尸体掉落

你已经死亡。

## 形态

${actor.signature.form}

## 尸体状态

${describeConditions(conditions)}

## 你所在舞台

${stage.name}：${stage.environment}

# 本轮任务

判断你这具尸体留下什么可以被别人捡走的材料。只写你身上产生的、别人能搜走拿在手上的实体残留，材质不限；不写你穿戴的东西。

材料名与描述是别人能看见的公共标签：不写只有你自己知道的秘密、身份与来历，不含角色名或编号引用。

不写你原本持有的道具；那些留在你的背包里，不走掉落。不写心理与规则，不解释推理过程。没有合理产物就提交空数组。完成后调用 ${DROP_TOOL_NAMES.dropMaterials} 提交。`;
}

/** 三句短事实直接当输入；兜底条件（只有 dead）不编细节。 */
function describeConditions(conditions: ConditionState): string {
  const lines = [
    ["姿态", conditions.posture],
    ["表面", conditions.surface],
    ["结构", conditions.structure],
  ].flatMap(([label, value]) => (value === null ? [] : [`${label}：${value}`]));
  return lines.length === 0 ? "无记录" : lines.join("\n");
}
