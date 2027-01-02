import type { ToolDefinition } from "../../../llm/types";
import { STAGE_TURN_TOOL_NAMES } from "./tool-names";

/**
 * stage 回合的非动作工具：终结。
 *
 * 仲裁动作的工具契约在 `actions/stage/*`，装配见 `actions/stage/toolkit.ts`，编排见 `./prompt.ts`。
 */

/** 终结工具：把本回合已暂存的动作交出去；空计划表示本回合无改动。 */
export function buildFinishStageTurnTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TURN_TOOL_NAMES.finishTurn,
      description:
        "终结本回合：本回合写库的动作按加入顺序落账；没有动作时直接调用它，本回合就是无改动。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}
