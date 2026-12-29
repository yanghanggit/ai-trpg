import { STAGE_TOOL_NAMES } from "./tool-names";
/** stage 回合的工具契约：仲裁动作与它们的解析器。
 *
 * 这里只管形状与就地校验；语义（锚点/通路是否重复、通道是否存在）在 `arbitrate.ts`
 * 落账时统一校验，免得同一套规则写两遍。装配见 `./toolkit.ts`，编排见 `./prompt.ts`。
 */

import type { ToolDefinition } from "../../../llm/types";
import { GameError } from "../../errors";
import type { StageAction } from "../../kernel/actor-action";
import { parseStageSeq, type StageSeq } from "../../kernel/addressing/refs";
import { definitionKeyError } from "../../kernel/definition-key";

/*
 * stage 对 actor 的只读 inspect 已停用：stage 对本舞台的携带物本来就全知，只搬一份
 * 道具清单没有业务用处；而它真正缺的 stats 与存活状态偏偏没给——看得到的和想看的
 * 正好错开。要恢复时别只搬道具清单：把 `describeStats` 一起带上，并想清楚它和
 * actor 自己的 `inspect`（占一次行动、会惊动目标）差在哪。
 */

export function buildSubmitEnvironmentTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.submitEnvironment,
      description:
        "提交本舞台 environment 的完整快照；它是普通写动作，不结束本轮。没有变化就不要调用。",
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

/** 终结工具：把本轮已暂存的动作交出去；空计划表示本轮无改动。 */
export function buildFinishStageTurnTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.finishTurn,
      description: "结束本轮：本轮写库的动作按加入顺序落账；没有动作时直接调用它，本轮就是无改动。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

export function buildAddAnchorTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.addAnchor,
      description:
        "新增一个可交互锚点；key 创建后不变，名字与外观 look 必填，现状可选。look 创建后冻结不可改；锚点只是可供性，不承载效果与后果。",
      parameters: {
        type: "object",
        properties: {
          key: {
            type: "string",
            description:
              "锚点 key：创建后不变的语义 slug（小写字母、数字与连字符），例如 wall-niche；舞台内唯一，改名不改 key",
          },
          name: { type: "string", description: "锚点短名字" },
          look: { type: "string", description: "锚点外观；创建后冻结不可改，写恒定可见的样子" },
          situation: {
            type: "string",
            description: "可选的锚点现状；此刻的状态与变化，不复述外观，没有就省略",
          },
        },
        required: ["key", "name", "look"],
      },
    },
  };
}

export function buildRemoveAnchorTool(availableAnchorKeys: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.removeAnchor,
      description: "移除一个可交互锚点；它上面的道具会一起移除。",
      parameters: {
        type: "object",
        properties: {
          targetAnchorKey: {
            type: "string",
            description: "要移除的锚点 key",
            ...(availableAnchorKeys.length > 0 ? { enum: [...availableAnchorKeys] } : {}),
          },
        },
        required: ["targetAnchorKey"],
      },
    },
  };
}

export function buildUpdateAnchorTool(availableAnchorKeys: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.updateAnchor,
      description:
        "改写一个可交互锚点：提交它的完整文本（名字、现状），situation 省略或空串表示没有现状；外观 look 创建后冻结，不可改写。改名或改现状不改 key，也不影响挂在上面的道具。",
      parameters: {
        type: "object",
        properties: {
          targetAnchorKey: {
            type: "string",
            description: "要改写的锚点 key",
            ...(availableAnchorKeys.length > 0 ? { enum: [...availableAnchorKeys] } : {}),
          },
          name: { type: "string", description: "改写后的名字" },
          situation: {
            type: "string",
            description:
              "改写后的锚点现状；把当前状态与本轮变化合成一句完整快照，省略或空串表示没有现状",
          },
        },
        required: ["targetAnchorKey", "name"],
      },
    },
  };
}

/** 解析新增锚点；名称、外观与现状的语义在 applyStagePlan 里统一校验。 */
export function parseAddAnchor(args: Record<string, unknown>): StageAction {
  const key = typeof args.key === "string" ? args.key.trim() : "";
  const keyError = definitionKeyError(key, "锚点 key");
  if (keyError !== undefined) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.addAnchor}：${keyError}`);
  }
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (name.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.addAnchor} 需要非空 name`);
  }
  const look = typeof args.look === "string" ? args.look.trim() : "";
  if (look.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.addAnchor} 需要非空 look`);
  }
  const situation = typeof args.situation === "string" ? args.situation.trim() : "";
  return {
    kind: "add_anchor",
    key,
    name,
    look,
    ...(situation.length > 0 ? { situation } : {}),
  };
}

export function parseRemoveAnchor(args: Record<string, unknown>): StageAction {
  const targetAnchorKey =
    typeof args.targetAnchorKey === "string" ? args.targetAnchorKey.trim() : "";
  if (targetAnchorKey.length === 0) {
    throw new GameError(
      "invalid_action",
      `${STAGE_TOOL_NAMES.removeAnchor} 需要非空 targetAnchorKey`,
    );
  }
  return { kind: "remove_anchor", targetAnchorKey };
}

export function parseUpdateAnchor(args: Record<string, unknown>): StageAction {
  const targetAnchorKey =
    typeof args.targetAnchorKey === "string" ? args.targetAnchorKey.trim() : "";
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (targetAnchorKey.length === 0) {
    throw new GameError(
      "invalid_action",
      `${STAGE_TOOL_NAMES.updateAnchor} 需要非空 targetAnchorKey`,
    );
  }
  if (name.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.updateAnchor} 需要非空 name`);
  }
  const situation = typeof args.situation === "string" ? args.situation.trim() : "";
  return {
    kind: "update_anchor",
    targetAnchorKey,
    name,
    ...(situation.length > 0 ? { situation } : {}),
  };
}

/**
 * 施予状态效果：目标限同舞台角色，效果定义照记忆里的开场简报抄。
 */
export function buildApplyStatusEffectTool(input: {
  targetActorKeys: readonly string[];
}): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.applyStatusEffect,
      description:
        "给本舞台的一个角色施予一条状态效果，算本轮的一条写库动作。效果的定义必须照记忆里开场简报给出的抄，不要自己编；目标身上已经有同 key 的效果时，这一步只刷新它的剩余时长。",
      parameters: {
        type: "object",
        properties: {
          targetActorKey: {
            type: "string",
            description: "要施予的目标：同舞台角色的角色 key",
            ...(input.targetActorKeys.length > 0 ? { enum: [...input.targetActorKeys] } : {}),
          },
          effectKey: { type: "string", description: "效果的稳定 key，照开场简报抄" },
          effectName: { type: "string", description: "效果的名字，照开场简报抄" },
          effectContent: { type: "string", description: "写给当事人的规则文本，照开场简报抄" },
          effectDuration: {
            type: "integer",
            description: "剩余 actor 回合数：照开场简报抄，-1 表示不会自己消退",
          },
          effectAppearance: {
            type: "string",
            description: "看得见的样子，一句；开场简报没给就不填",
          },
          effectMode: {
            type: "string",
            enum: ["static", "agent"],
            description:
              "谁来结算：static 是引擎按固定数值，agent 是每回合由推理端按规则文本判定；开场简报没给就不填",
          },
        },
        required: ["targetActorKey", "effectKey", "effectName", "effectContent", "effectDuration"],
      },
    },
  };
}

export function parseApplyStatusEffect(args: Record<string, unknown>): StageAction {
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const targetActorKey = text(args.targetActorKey);
  const key = text(args.effectKey);
  const name = text(args.effectName);
  const content = text(args.effectContent);
  const appearance = text(args.effectAppearance);
  const duration = typeof args.effectDuration === "number" ? args.effectDuration : Number.NaN;
  const mode =
    args.effectMode === "agent" ? "agent" : args.effectMode === "static" ? "static" : undefined;
  if (
    targetActorKey.length === 0 ||
    key.length === 0 ||
    name.length === 0 ||
    content.length === 0 ||
    !Number.isInteger(duration)
  ) {
    throw new GameError(
      "invalid_action",
      `${STAGE_TOOL_NAMES.applyStatusEffect} 需要 targetActorKey 与完整的 effectKey / effectName / effectContent / effectDuration`,
    );
  }
  return {
    kind: "apply_status_effect",
    targetActorKey,
    effect: {
      key,
      name,
      content,
      duration,
      ...(appearance.length === 0 ? {} : { appearance }),
      ...(mode === undefined ? {} : { mode }),
    },
  };
}

/** 把一条需要世界知晓的舞台报告记进本轮，算本轮的一条写库动作。 */
export function buildNotifyWorldTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_TOOL_NAMES.notifyWorld,
      description: `把一条需要世界知晓的舞台报告记进本轮，算本轮的一条写库动作。报告只写本舞台已发生的事实与需要裁决的问题，不写裁决、结论与后果；状态描述、担忧与请求知情都不是事实，不要报。`,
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
      description: `把本舞台通往某个尚未开启的相邻舞台的通道打开，算本轮的一条写库动作。`,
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
        "改写一条通路：提交它的完整文本（名字、现状），situation 省略或空串表示没有现状；通路 key 创建后冻结，布景与拓扑不可改写。注意这里是抽象通路本身，不是它上面的布景道具。",
      parameters: {
        type: "object",
        properties: {
          targetGateKey: {
            type: "string",
            description: "要改写的通路 key",
            ...(availableGateKeys.length > 0 ? { enum: [...availableGateKeys] } : {}),
          },
          name: { type: "string", description: "改写后的通路名字" },
          situation: {
            type: "string",
            description:
              "改写后的通路现状；把当前状态与本轮变化合成一句完整快照，省略或空串表示没有现状",
          },
        },
        required: ["targetGateKey", "name"],
      },
    },
  };
}

export function parseUpdateGate(args: Record<string, unknown>): StageAction {
  const targetGateKey = typeof args.targetGateKey === "string" ? args.targetGateKey.trim() : "";
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (targetGateKey.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.updateGate} 需要非空 targetGateKey`);
  }
  if (name.length === 0) {
    throw new GameError("invalid_action", `${STAGE_TOOL_NAMES.updateGate} 需要非空 name`);
  }
  const situation = typeof args.situation === "string" ? args.situation.trim() : "";
  return {
    kind: "update_gate",
    targetGateKey,
    name,
    ...(situation.length > 0 ? { situation } : {}),
  };
}
