import { DEATH_ACTION_SUMMARIES } from "../../actions/catalog";
import { DEATH_ACTION_TOOL_NAMES } from "../../actions/tool-names";
import type { DeathPlanContext } from "./context";
import { DEATH_PLAN_TOOL_NAMES } from "./tool-names";

/** 死亡计划的任务提示词：只写死亡事实与计划流程；宪法与长期记忆沿用死者。 */
export function buildDeathPlanInput(context: DeathPlanContext, maxIterations: number): string {
  const { current } = context;
  const actor = current.actor;
  const dropMaterials = DEATH_ACTION_TOOL_NAMES.drop_materials;
  const finish = DEATH_PLAN_TOOL_NAMES.finishTurn;
  const dropLine = context.allowed.includes("drop_materials")
    ? `1. 决定：判断这具尸体新留下什么能被别人搜走拿在手上的材料；你已经死亡，原本持有的道具已经转入掉落道具，不在这里处置。
2. 留下材料（若有）：调用 ${dropMaterials}（${DEATH_ACTION_SUMMARIES.drop_materials}），把全部材料放进同一次调用。
3. 终结：${finish} 与 ${dropMaterials} 在同一回复里调用；决定不留材料时不要调用 ${dropMaterials}，直接调用 ${finish} 终结空计划。未调用 ${finish} 时暂存的材料整份作废，不落账。`
    : `1. 这具尸体没有可用的死亡动作：直接调用 ${finish} 终结空计划。`;
  return `# 死亡计划

你已经死亡。

## 形态

${actor.signature.form}

## 尸体状态

${actor.conditions?.text.trim() || "无记录"}

# 本次任务

约束：最多 ${maxIterations} 次推理。

${dropLine}`;
}
