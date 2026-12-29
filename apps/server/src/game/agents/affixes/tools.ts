import type { ToolDefinition } from "../../../llm/types";
import { OBSERVATION_TEMPLATE_REFS } from "../../kernel/observation-template";
import { AFFIX_TOOL_NAMES } from "./tool-names";

export function buildAffixTools(
  targetActorKeys: readonly string[],
  affixNames: readonly string[],
  anchorKeys: readonly string[],
  sceneryItems: readonly { seq: number; name: string }[] = [],
): {
  damageTarget: ToolDefinition;
  recordObservation: ToolDefinition;
  submitAffix: ToolDefinition;
} {
  return {
    damageTarget: {
      type: "function",
      function: {
        name: AFFIX_TOOL_NAMES.damageTarget,
        description:
          "对舞台中的一个角色追加词缀伤害；damageAmount 是减防前的追加值，不是最终总伤害，也不要重复静态结算——引擎会统一减一次目标格挡。",
        parameters: {
          type: "object",
          properties: {
            affixName: {
              type: "string",
              enum: [...affixNames],
              description: "是哪条词缀产生的追加",
            },
            targetActorKey: {
              type: "string",
              enum: [...targetActorKeys],
              description: "追加伤害的目标角色 key",
            },
            damageAmount: {
              type: "integer",
              minimum: 1,
              description: "减防前的补充伤害；引擎会统一减去目标格挡",
            },
            reason: {
              type: "string",
              description: "判定依据：目标身上支撑本次追加的特征",
            },
          },
          required: ["affixName", "targetActorKey", "damageAmount"],
        },
      },
    },
    recordObservation: {
      type: "function",
      function: {
        name: AFFIX_TOOL_NAMES.recordObservation,
        description: `把词缀造成的可见后果写进舞台；不扣血、不改数值。同一词缀、同一目标只留一条，后一次覆盖前一次。`,
        parameters: {
          type: "object",
          properties: {
            affixName: {
              type: "string",
              enum: [...affixNames],
              description: "是哪条词缀产生的观察",
            },
            targetActorKey: {
              type: "string",
              enum: [...targetActorKeys],
              description: "产生可见观察的目标角色 key",
            },
            ...(anchorKeys.length > 0
              ? {
                  targetAnchorKey: {
                    type: "string",
                    enum: [...anchorKeys],
                    description:
                      "产生可见观察的锚点 key（与 targetActorKey / targetItemSeq 三选一）",
                  },
                }
              : {}),
            ...(sceneryItems.length > 0
              ? {
                  targetItemSeq: {
                    type: "integer",
                    enum: sceneryItems.map((item) => item.seq),
                    description: `产生可见观察的布景道具序号（可选：${sceneryItems
                      .map((item) => `${item.name}（道具序号 ${item.seq}）`)
                      .join("、")}；与 targetActorKey / targetAnchorKey 三选一）`,
                  },
                }
              : {}),
            visibility: {
              type: "string",
              enum: ["stage", "target"],
              description: "可见范围：stage 全舞台，target 只有当事人",
            },
            template: {
              type: "array",
              minItems: 1,
              description:
                "观察模板：按顺序拼接的片段。每段只含 text（可见事实，第三人称）或 ref（source / target / anchor / item / targetItem）；文本里的花括号只是字面文字；不得写名字。",
              items: {
                type: "object",
                properties: {
                  text: { type: "string", description: "字面文本片段" },
                  ref: {
                    type: "string",
                    enum: [...OBSERVATION_TEMPLATE_REFS],
                    description: "引用片段",
                  },
                },
                additionalProperties: false,
              },
            },
          },
          required: ["affixName", "template"],
        },
      },
    },
    submitAffix: {
      type: "function",
      function: {
        name: AFFIX_TOOL_NAMES.submit,
        description: "结束这次词缀任务，把判定交回引擎。",
        parameters: { type: "object", properties: {}, required: [] },
      },
    },
  };
}
