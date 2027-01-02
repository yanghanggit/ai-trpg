import { STAGE_TOOL_NAMES } from "./tool-names";
/** stage 回合的工具契约：仲裁动作与它们的解析器。
 *
 * 这里只管形状与就地校验；语义（区域/通路是否存在、通道是否存在）在 `arbitrate.ts`
 * 落账时统一校验，免得同一套规则写两遍。装配见 `./toolkit.ts`，编排见 `./prompt.ts`。
 */

import type { ToolDefinition } from "../../../llm/types";
import { GameError } from "../../errors";
import { parseStageSeq, type StageSeq } from "../../kernel/addressing/refs";
import type { StageAction } from "../../kernel/stage-action";

/*
 * stage 工具不提供查看 actor 道具的入口：stage 对本舞台携带物全知；
 * actor 自己的 `examine` 占一次行动且会惊动目标。
 */

export function buildSubmitEnvironmentTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.submitEnvironment,
      description:
        "提交本舞台 environment 的完整快照；它是普通写动作，不结束本回合。没有变化就不要调用。",
      parameters: {
        type: "object",
        properties: {
          environment: {
            type: "string",
            description:
              "更新后的完整 environment 快照；只写此刻可被观察到的状态，不含角色名、角色行动，也不要点名还没打通的通道对面是哪里。",
          },
        },
        required: ["environment"],
      },
    },
  };
}

export function parseEnvironment(args: Record<string, unknown>): string | undefined {
  const environment = typeof args.environment === "string" ? args.environment.trim() : "";
  return environment.length > 0 ? environment : undefined;
}

/** 终结工具：把本回合已暂存的动作交出去；空计划表示本回合无改动。 */
export function buildFinishStageTurnTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.finishTurn,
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

export function buildUpdateZoneTool(availableZoneKeys: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.updateZone,
      description:
        "改写一个区域的现状：区域由内容层固定，key、名字与道具都不可改；只提交 situation 的完整快照，省略或空串表示没有现状。",
      parameters: {
        type: "object",
        properties: {
          targetZoneKey: {
            type: "string",
            description: "要改写的区域 key",
            ...(availableZoneKeys.length > 0 ? { enum: [...availableZoneKeys] } : {}),
          },
          situation: {
            type: "string",
            description:
              "改写后的区域现状；把当前状态与本回合变化合成一句完整快照，省略或空串表示没有现状",
          },
        },
        required: ["targetZoneKey"],
      },
    },
  };
}

export function parseUpdateZone(args: Record<string, unknown>): StageAction {
  const targetZoneKey = typeof args.targetZoneKey === "string" ? args.targetZoneKey.trim() : "";
  if (targetZoneKey.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.updateZone} 需要非空 targetZoneKey`);
  }
  const situation = typeof args.situation === "string" ? args.situation.trim() : "";
  return {
    kind: "update_zone",
    targetZoneKey,
    ...(situation.length > 0 ? { situation } : {}),
  };
}

/**
 * 施予状态效果：目标限同舞台角色，效果定义照记忆里的开场简报抄。
 */
export function buildAddStatusEffectTool(input: {
  targetActorKeys: readonly string[];
}): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.addStatusEffect,
      description:
        "给本舞台的一个角色施予一条状态效果，算本回合的一条写库动作。效果的定义必须照记忆里开场简报给出的抄，不要自己编；目标身上已经有同 key 的效果时，这一步只刷新它的剩余时长。",
      parameters: {
        type: "object",
        properties: {
          targetActorKey: {
            type: "string",
            description: "要施予的目标：同舞台角色的角色 key",
            ...(input.targetActorKeys.length > 0 ? { enum: [...input.targetActorKeys] } : {}),
          },
          statusEffectKey: { type: "string", description: "效果的稳定 key，照开场简报抄" },
          statusEffectName: { type: "string", description: "效果的名字，照开场简报抄" },
          statusEffectContent: {
            type: "string",
            description: "写给当事人的规则文本，照开场简报抄",
          },
          statusEffectDuration: {
            type: "integer",
            description: "剩余 actor 回合数：照开场简报抄，-1 表示不会自己消退",
          },
          statusEffectAppearance: {
            type: "string",
            description: "看得见的样子，一句；开场简报没给就不填",
          },
          statusEffectMode: {
            type: "string",
            enum: ["static", "agent"],
            description:
              "谁来结算：static 是引擎按固定数值，agent 是每回合由推理端按规则文本判定；开场简报没给就不填",
          },
        },
        required: [
          "targetActorKey",
          "statusEffectKey",
          "statusEffectName",
          "statusEffectContent",
          "statusEffectDuration",
        ],
      },
    },
  };
}

export function parseAddStatusEffect(args: Record<string, unknown>): StageAction {
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const targetActorKey = text(args.targetActorKey);
  const key = text(args.statusEffectKey);
  const name = text(args.statusEffectName);
  const content = text(args.statusEffectContent);
  const appearance = text(args.statusEffectAppearance);
  const duration =
    typeof args.statusEffectDuration === "number" ? args.statusEffectDuration : Number.NaN;
  const mode =
    args.statusEffectMode === "agent"
      ? "agent"
      : args.statusEffectMode === "static"
        ? "static"
        : undefined;
  if (
    targetActorKey.length === 0 ||
    key.length === 0 ||
    name.length === 0 ||
    content.length === 0 ||
    !Number.isInteger(duration)
  ) {
    throw new GameError(
      "invalid_action",
      `${STAGE_TOOL_NAMES.addStatusEffect} 需要 targetActorKey 与完整的 statusEffectKey / statusEffectName / statusEffectContent / statusEffectDuration`,
    );
  }
  return {
    kind: "add_status_effect",
    targetActorKey,
    statusEffect: {
      key,
      name,
      content,
      duration,
      ...(appearance.length === 0 ? {} : { appearance }),
      ...(mode === undefined ? {} : { mode }),
    },
  };
}

/** 把一条需要世界知晓的舞台报告记进本回合，算本回合的一条写库动作。 */
export function buildNotifyWorldTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.notifyWorld,
      description: `把一条需要世界知晓的舞台报告记进本回合，算本回合的一条写库动作。报告只写本舞台已发生的事实与需要裁决的问题，不写裁决、结论与后果；状态描述、担忧与请求知情都不是事实，不要报。`,
      parameters: {
        type: "object",
        properties: {
          content: {
            type: "string",
            description: "发给世界的舞台报告。",
          },
        },
        required: ["content"],
      },
    },
  };
}

export function parseWorldNotification(args: Record<string, unknown>): string {
  const content = typeof args.content === "string" ? args.content.trim() : "";
  if (content.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.notifyWorld} 需要非空 content`);
  }
  return content;
}

/** 候选只含本舞台已声明、仍未开启的邻边。 */
export function buildOpenPassageTool(sealedStageSeqs: readonly StageSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.openPassage,
      description: `把本舞台通往某个尚未开启的相邻舞台的通道打开，算本回合的一条写库动作。`,
      parameters: {
        type: "object",
        properties: {
          targetStageSeq: {
            type: "integer",
            description: "要打开通道的相邻舞台序号；只能从尚未开启的通道中选择",
            ...(sealedStageSeqs.length > 0 ? { enum: [...sealedStageSeqs] } : {}),
          },
        },
        required: ["targetStageSeq"],
      },
    },
  };
}

export function parseOpenPassage(args: Record<string, unknown>): StageAction {
  const targetStageSeq = parseStageSeq(
    args.targetStageSeq,
    `${STAGE_TOOL_NAMES.openPassage} 的 targetStageSeq`,
  );
  return { kind: "open_passage", targetStageSeq };
}

export function buildUpdateGateTool(availableGateKeys: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.updateGate,
      description:
        "改写一条通路的现状（situation）；通路 key 与名字创建后冻结，挂载道具（含布景）与拓扑不可改写。注意这里是抽象通路本身，不是它上面的布景道具。",
      parameters: {
        type: "object",
        properties: {
          targetGateKey: {
            type: "string",
            description: "要改写的通路 key",
            ...(availableGateKeys.length > 0 ? { enum: [...availableGateKeys] } : {}),
          },
          situation: {
            type: "string",
            description:
              "改写后的通路现状；把当前状态与本回合变化合成一句完整快照，省略或空串表示没有现状",
          },
        },
        required: ["targetGateKey"],
      },
    },
  };
}

export function parseUpdateGate(args: Record<string, unknown>): StageAction {
  const targetGateKey = typeof args.targetGateKey === "string" ? args.targetGateKey.trim() : "";
  if (targetGateKey.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.updateGate} 需要非空 targetGateKey`);
  }
  const situation = typeof args.situation === "string" ? args.situation.trim() : "";
  return {
    kind: "update_gate",
    targetGateKey,
    ...(situation.length > 0 ? { situation } : {}),
  };
}
