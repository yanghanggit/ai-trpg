import type { ToolDefinition } from "../../../llm/types";
import { EFFECT_SETTLEMENT_TOOL_NAMES } from "./tool-names";

/** 结算端的工具契约：只能动当事人自己的效果，键取自它此刻身上的名单。 */
export function buildRemoveStatusEffectTool(effectKeys: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: EFFECT_SETTLEMENT_TOOL_NAMES.remove,
      description:
        "移除当事人身上的一条状态效果；键只能从他此刻身上的效果里选，不能发明。移除的文本由引擎写。",
      parameters: {
        type: "object",
        properties: {
          effectKey: {
            type: "string",
            description: "要移除的效果 key",
            ...(effectKeys.length > 0 ? { enum: [...effectKeys] } : {}),
          },
        },
        required: ["effectKey"],
      },
    },
  };
}

/** 终结工具：把本轮已暂存的移除交出去；空计划表示这一回合没有补充后果。 */
export function buildFinishStatusSettlementTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: EFFECT_SETTLEMENT_TOOL_NAMES.submit,
      description: "结束这次结算，把判定交回引擎；没有要移除的就直接调用它。",
      parameters: { type: "object", properties: {}, required: [] },
    },
  };
}
