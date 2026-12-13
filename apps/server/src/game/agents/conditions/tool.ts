import type { ToolDefinition } from "../../../llm/types";
import { GameError } from "../../errors";
import { assertWorldFaceText, NAME_MARKER_PATTERN } from "../../kernel/addressing";
import { CONDITIONS_TOOL_NAMES } from "./tool-names";

/**
 * 情景条件的提交契约与校验：只有一段文字，写目标此刻的可见事实。
 *
 * 它是外观的输入，不是外观本身：只写看得见的事实，观感留给外观那一步。
 */

/** 单条条件的长度上限。它不是全局配额，只属于条件推理。 */
const MAX_CONDITION_LENGTH = 240;

/** 条件推理只有这一个终止工具。 */
export function buildSubmitConditionsTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: CONDITIONS_TOOL_NAMES.submit,
      description: "提交目标此刻的可见状态：一段第三人称的短事实。",
      parameters: {
        type: "object",
        properties: {
          condition: {
            type: "string",
            description: "身体此刻的摆位、表面痕迹与轮廓变化合成的一段话",
          },
        },
        required: ["condition"],
      },
    },
  };
}

/** 非空、单行、不超长，且不含名字与编号。 */
export function parseCondition(
  args: Record<string, unknown>,
  actorNames: readonly string[] = [],
): string {
  const raw = args.condition;
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length === 0) {
    throw new GameError("invalid_action", "情景条件不能为空");
  }
  if (text.length > MAX_CONDITION_LENGTH) {
    throw new GameError("invalid_action", `情景条件不能超过 ${MAX_CONDITION_LENGTH} 字`);
  }
  if (/[\r\n]/.test(text)) {
    throw new GameError("invalid_action", "情景条件必须是单行");
  }
  if (NAME_MARKER_PATTERN.test(text)) {
    throw new GameError("invalid_action", "情景条件不能包含 # 标记");
  }
  assertWorldFaceText(text, actorNames, "情景条件");
  return text;
}

/** 条件推理共用的写作约束。 */
export const CONDITION_RULES = `只写看得见的事实，不写观感、比喻与心理，也不解释过程。

不写名字与引用：条件会进外观推理与调试面，不能带角色名或 # 编号。完成后调用 ${CONDITIONS_TOOL_NAMES.submit} 提交。`;
