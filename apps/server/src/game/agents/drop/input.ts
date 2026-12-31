import type { ActorState } from "../../kernel/actor-state";
import { DROP_TOOL_NAMES } from "./tool";

/**
 * 掉落推理的输入：形态与情景条件。
 * 宪法与过往由旁路从死者记忆取；环境只经情景条件进入。
 */
export function buildDropInput(actor: ActorState): string {
  return `# 尸体掉落

你已经死亡。

## 形态

${actor.signature.form}

## 尸体状态

${actor.conditions?.text.trim() || "无记录"}

# 本次任务

判断你这具尸体留下什么可以被别人捡走的材料。只写你身上产生的、别人能搜走拿在手上的实体残留，材质不限；不写你穿戴的东西。

每条材料给出小写 slug 的 key、名字、外观与数量；描述可选，只写表面之外的稳定信息，不复述外观，不需要就省略。不同材料不能同 key 或同名，同一材料复用同一个 key。材料名、外观与描述是别人能看见的公共标签：不写只有你自己知道的秘密、身份与来历，不含角色名。

不写你原本持有的道具；它们已在死亡时全部转入掉落道具，这里只写新产生的材料。不写心理与规则，不解释推理过程。没有合理产物就提交空数组。完成后调用 ${DROP_TOOL_NAMES.dropMaterials} 提交。`;
}
