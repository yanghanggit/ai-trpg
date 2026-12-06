import type { ToolDefinition } from "../../../llm/types";
import { GameError } from "../../errors";
import { assertWorldFaceText, NAME_MARKER_PATTERN } from "../../kernel/addressing";
import { CONDITIONS_TOOL_NAMES } from "./tool-names";

/**
 * 情景条件的提交契约与校验。
 *
 * 三个维度各写一句短事实：姿态、表面、结构。它是外观的输入，不是外观本身——
 * 只写看得见的事实，观感留给外观那一步。
 */

/** 单条事实的长度上限。它不是全局配额，只属于条件推理。 */
const MAX_CONDITION_FIELD_LENGTH = 80;

/** 三个维度与它们各自的中文名；解析与报错共用这一张表。 */
export const CONDITION_FIELDS = {
  posture: "姿态",
  surface: "表面",
  structure: "结构",
} as const;

export type ConditionFacts = {
  posture: string;
  surface: string;
  structure: string;
};

/** 条件推理只有这一个终止工具。 */
export function buildSubmitConditionsTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: CONDITIONS_TOOL_NAMES.submit,
      description: "提交死亡造成的可见状态：姿态、表面与结构各一句短事实。",
      parameters: {
        type: "object",
        properties: {
          posture: {
            type: "string",
            description: "身体此刻的摆放与朝向",
          },
          surface: {
            type: "string",
            description: "身体与随身穿戴的外表上能被看见的痕迹",
          },
          structure: {
            type: "string",
            description: "身体轮廓与支撑关系上的变化",
          },
        },
        required: ["posture", "surface", "structure"],
      },
    },
  };
}

/** 三句事实的写入校验：非空、单行、不超长，且不含名字与编号。 */
export function parseConditions(
  args: Record<string, unknown>,
  actorNames: readonly string[] = [],
): ConditionFacts {
  return {
    posture: parseField(args.posture, CONDITION_FIELDS.posture, actorNames),
    surface: parseField(args.surface, CONDITION_FIELDS.surface, actorNames),
    structure: parseField(args.structure, CONDITION_FIELDS.structure, actorNames),
  };
}

function parseField(raw: unknown, label: string, actorNames: readonly string[]): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length === 0) {
    throw new GameError("invalid_action", `${label}不能为空`);
  }
  if (text.length > MAX_CONDITION_FIELD_LENGTH) {
    throw new GameError("invalid_action", `${label}不能超过 ${MAX_CONDITION_FIELD_LENGTH} 字`);
  }
  if (/[\r\n]/.test(text)) {
    throw new GameError("invalid_action", `${label}必须是单行`);
  }
  if (NAME_MARKER_PATTERN.test(text)) {
    throw new GameError("invalid_action", `${label}不能包含 # 标记`);
  }
  assertWorldFaceText(text, actorNames, label);
  return text;
}

/** 条件推理共用的写作约束。 */
export const CONDITION_RULES = `只写看得见的事实，不写观感、比喻与心理，也不解释过程。三个维度各管一件事，不要互相重复。

不写名字与引用：条件会进外观推理与调试面，不能带角色名或 # 编号。完成后调用 ${CONDITIONS_TOOL_NAMES.submit} 提交。`;
