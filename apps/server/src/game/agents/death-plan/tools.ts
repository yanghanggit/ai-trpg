import type { ToolDefinition } from "../../../llm/types";
import { DEATH_PLAN_TOOL_NAMES } from "./tool-names";

/** 终结死亡计划：空计划表示这具尸体没有新留下的材料。 */
export function buildFinishActorDeathTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: DEATH_PLAN_TOOL_NAMES.finishTurn,
      description:
        "终结死亡计划：已暂存的死亡动作按加入顺序落账；没有动作时直接调用它，表示不留材料。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}
