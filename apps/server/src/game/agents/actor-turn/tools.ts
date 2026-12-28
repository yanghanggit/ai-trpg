import { ACTOR_TOOL_NAMES } from "./tool-names";

/**
 * actor 回合的工具契约：查询、称呼与收尾，以及它们各自的解析器与结果渲染。
 *
 * 与 stage / world 的 `tools.ts` 同层：这里只管模型看得见的形状、就地校验，
 * 以及该工具把自己读到的东西渲染成什么文本。动作工具不在这里——它们与玩家入口
 * 共用，留在 `actions/*`；调度表在 `actions/registry.ts`，编排见 `./prompt.ts`。
 *
 * 零参的工具也写成 builder、不导出共享常量：工具形状按回合装配，参数里带本回合的
 * 可见范围。判据与代价见 `docs/agents.md` 的「工具构造」。
 */

import { GAMEPLAY_RULES } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { STAT_LABELS } from "@ai-trpg/engine/stats";
import type { ToolDefinition } from "../../../llm/types";
import type { RagSearchResult } from "../../../rag/types";
import type { ActorWithStage } from "../../actor-state/locate";
import { perceivedActorsFor } from "../../actor-state/perception";
import { visitedStagesForActor, visitedTeleportTargetsFor } from "../../actor-state/visit";
import { GameError } from "../../errors";
import {
  describeEquipment,
  describeEquipmentBrief,
  describeItems,
} from "../../item-state/describe";
import type { ActorState } from "../../kernel/actor-state";
import { addressLookupFor, refOf } from "../../kernel/addressing/projection";
import {
  parseSignatureName,
  parseSignatureSeq,
  type SignatureSeq,
  UNNAMED_STAGE_LABEL,
} from "../../kernel/addressing/refs";
import type { GameStateSlice } from "../../kernel/game-state";
import { describeStatusEffect, STATUS_EFFECT_LABEL } from "../../kernel/status-effects";
import { isAlive } from "../../lookup";
import type { RouteQuestion } from "../../route/types";
import { describeStageAnchorsSection } from "../../stage-state/describe";
import { combatReadoutOf } from "../../values/readout";
import {
  moveExitsForActor,
  renderStageEnvironmentForActor,
  sealedVisitedStageRefsForActor,
} from "./observed-stage";

export function buildGetSelfTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.getSelf,
      description:
        "查看自己的外观、数值、存活状态、穿戴槽与全部道具。数值里的力量与敏捷是源属性（含穿戴加成）；伤害与格挡是结算口径的现值：力量换算成伤害，再加上装备的伤害；格挡全部来自穿戴的装备。敏捷只影响行动顺位。这些是结算的读数，不是面板上限。只读。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

/** 查询不占行动名额；命中条目在落账时写入检索记忆。 */
export function buildQueryTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.query,
      description:
        "检索当前世界中你有条件知道的固定事实：常识，以及你的出身与训练让你读得懂的部分。世界事实由它供给，不由角色编造；查不到的，只代表你不知道，不代表世界没有，不要替它补写。命中的条目会记进你的记忆，不必重复查；不占行动名额，可多次调用。",
      parameters: {
        type: "object",
        properties: {
          keywords: {
            type: "string",
            description:
              "检索关键词：2～4 个名词或短语，空格分隔；不要写整句提问，也不要询问角色秘密或当前状态",
          },
        },
        required: ["keywords"],
      },
    },
  };
}

/** 回忆自己的旧事；记忆主体由回合状态决定，不占行动名额，命中条目落账时写入检索记忆。 */
export function buildRecallSelfTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.recallSelf,
      description:
        "回忆你自己在世界开始之前的经历与旧事：身世、旧事、私人关系、秘密与行当经验。设定里只留骨架与约束，展开细节由它供给；它只属于你自己，查不到只代表你想不起更多，不代表世上没有。想起的条目会记进你的记忆，不必重复回忆；不占行动名额，可多次调用。",
      parameters: {
        type: "object",
        properties: {
          keywords: {
            type: "string",
            description:
              "检索关键词：2～4 个名词或短语，空格分隔；不要写整句提问，也不要询问当前状态",
          },
        },
        required: ["keywords"],
      },
    },
  };
}

export function describePersonalKnowledgeResults(
  keywords: string,
  results: readonly RagSearchResult[],
): string {
  if (results.length === 0) {
    return `# 个人回忆
检索词：${keywords}
（你想不起相关的旧事）`;
  }
  const lines = results.map((result, index) => {
    const { category } = result.metadata;
    const label = typeof category === "string" && category.length > 0 ? `（${category}）` : "";
    return `${index + 1}. ${label}${result.content}`;
  });
  return `# 个人回忆
检索词：${keywords}
${lines.join("\n")}

以上是你自己的旧日记忆；不等于当前现场，也不代表别人知道。`;
}

export function describeKnowledgeResults(
  keywords: string,
  results: readonly RagSearchResult[],
): string {
  if (results.length === 0) {
    return `# 世界知识检索
检索词：${keywords}
（知识库中未检索到相关信息）`;
  }
  // 分类来自入库时写下的 metadata.category：它是结构信息，模型用它组织回答；
  // 相似度不写进文本——它只是余弦相似度，模型容易读成置信度。
  const lines = results.map((result, index) => {
    const { category } = result.metadata;
    const label = typeof category === "string" && category.length > 0 ? `（${category}）` : "";
    return `${index + 1}. ${label}${result.content}`;
  });
  return `# 世界知识检索
检索词：${keywords}
${lines.join("\n")}

检索结果只是世界层面的文本记载；不等于你亲眼所见，也不能据此知道角色秘密或当前状态。`;
}

/** 只读：让角色回看自己去过的舞台，不占行动名额。 */
export function buildGetVisitedStagesTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.getVisitedStages,
      description: "查看你去过的舞台（含当前舞台）。只读。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

export function buildFinishTurnTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.finishTurn,
      description: "结束本轮：已暂存的行动与认知更新按此落账。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

/**
 * actor 只能看自己所在的舞台：工具不接受舞台名，视野由回合状态决定。
 *
 * 参数化舞台名时，模型可以点名别的舞台；这里直接把入口收窄到当前舞台。
 */
export function buildActorLookStageTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.lookStage,
      description:
        "重新查看你所在舞台的环境、在场角色、可交互锚点及其上的道具与可去方向。只看得到本舞台，看不了别的舞台。只读，可多次调用。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

/**
 * 记下一个签名的当前名字。
 *
 * 名字是观察者的认知，不要求是真名；同一个目标序号再次调用会覆盖旧名字。
 * 它只改自己的记忆，不产生公共事件，也不占行动名额。
 */
export function buildRecognizeIdentityTool(targetSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.recognizeIdentity,
      description: `把某个目标序号记成你认得的名字。

同一个目标序号再次记录会覆盖旧名字。它只写进你自己的记忆。
目标序号只能取自你此刻看到的名单，不要凭印象或猜想去写。`,
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: {
            type: "integer",
            description: "对方在当前舞台名单里的目标序号",
            ...(targetSeqs.length > 0 ? { enum: [...targetSeqs] } : {}),
          },
          name: {
            type: "string",
            description: "你想怎么称呼对方；用一小段，不必是真名",
          },
        },
        required: ["targetSignatureSeq", "name"],
      },
    },
  };
}

/**
 * 回忆从 A 到 B 怎么走。
 *
 * 只读，但结论会在计划落账时写进自己的记忆，所以它不是纯粹的查询工具。
 * 端点只要求是能解析到的真名，不要求去过：地名写错时整次回忆记为「无法寻路」。
 * 候选不做成 enum——地名可以来自任何地方，服务端按名字解析，解析不到就是一次失败。
 */
export function buildRecallRouteTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.recallRoute,
      description: `回忆从 A 到 B 怎么走，结论会写进你自己的记忆。

起点与终点都写舞台真名，不能写目标序号或「${UNNAMED_STAGE_LABEL}」；中间站可以是不认识的地方，会以展示文案标出。能走通就给整条路线；走不通时把断处标成 →[封着]→，可能给出多条。地名写错（没有这个舞台）时，这次回忆会被记成「无法寻路」。`,
      parameters: {
        type: "object",
        properties: {
          from: {
            type: "string",
            description: "起点舞台名；省略表示你当前所在的舞台",
          },
          to: { type: "string", description: "终点舞台名" },
        },
        required: ["to"],
      },
    },
  };
}

export function parseRecallRoute(args: Record<string, unknown>): RouteQuestion {
  const to = typeof args.to === "string" ? args.to.trim() : "";
  if (to.length === 0) {
    throw new GameError("invalid_action", `${ACTOR_TOOL_NAMES.recallRoute} 需要非空 to`);
  }
  const from = typeof args.from === "string" ? args.from.trim() : "";
  return { ...(from.length > 0 ? { fromStageRef: from } : {}), toStageRef: to };
}

export function parseRecognizeIdentity(args: Record<string, unknown>): {
  targetSignatureSeq: SignatureSeq;
  name: string;
} {
  return {
    targetSignatureSeq: parseSignatureSeq(
      args.targetSignatureSeq,
      `${ACTOR_TOOL_NAMES.recognizeIdentity} 的 targetSignatureSeq`,
    ),
    name: parseSignatureName(args.name),
  };
}

/**
 * 只列参与结算的属性，免得模型据此推断出不存在的机制。
 *
 * 力量与敏捷是源属性现值（本体 + 穿戴加成 + 状态效果）；伤害、格挡与生命上限由本局规则现算，
 * 不在角色身上存储。渲染统一用中文名：字段名与中文的对应只在工具契约里说一次，这里不再中英混排。
 * 智慧没有读取点，所以不给它一行。
 */
export function describeStats(actor: ActorState, rules: GameplayRules = GAMEPLAY_RULES): string {
  const readout = combatReadoutOf(actor, rules);
  // 效果只在这里展开说明：数值已经计进力量/敏捷，这里不重复再算一遍。
  const effects =
    actor.statusEffects.length === 0
      ? ""
      : `\n${STATUS_EFFECT_LABEL}：${actor.statusEffects.map(describeStatusEffect).join("；")}`;
  return `角色：${actor.name}
HP：${actor.hp}/${readout.stats.maxHp}
${STAT_LABELS.strength}：${readout.sources.strength}
${STAT_LABELS.agility}：${readout.sources.agility}
${STAT_LABELS.damage}：${readout.stats.damage}
${STAT_LABELS.block}：${readout.stats.block}${effects}
状态：${isAlive(actor) ? "存活" : "已死亡"}${actor.concealed ? "（隐匿）" : ""}`;
}

export function describeSelf(actor: ActorState, rules: GameplayRules = GAMEPLAY_RULES): string {
  return `外观：${actor.appearance.text}
${describeStats(actor, rules)}
${describeEquipment(actor)}
${describeItems(actor)}`;
}

/** actor 视角的舞台视图：只读当前舞台，名字走观察者相对的引用。 */
export function describeStageForActor(state: GameStateSlice, current: ActorWithStage): string {
  const stage = current.stage;
  const address = addressLookupFor(state, current.actor, stage);
  const exits = moveExitsForActor(state, current);
  const moves = exits.map(
    (exit) =>
      `${exit.anchorKey}（${exit.anchorName}） → 目标序号 ${exit.targetStageSeq}（${exit.displayLabel}）`,
  );
  const remembered = sealedVisitedStageRefsForActor(state, current);
  const canTeleport = current.actor.actions.includes("teleport");
  const teleportLines = visitedTeleportTargetsFor(state, current.actor, stage)
    .map((candidate) => candidate.name)
    .join("、");
  const actors =
    stage.actors.length === 0
      ? "无"
      : perceivedActorsFor(stage, current.actor.id)
          .map((actor) => {
            const worn = describeEquipmentBrief(actor);
            const dead = isAlive(actor) ? "" : "（已死亡）";
            return `目标序号 ${actor.signature.seq}｜${refOf(address(actor.id))}${dead}${worn.length === 0 ? "" : `｜${worn}`}`;
          })
          .join("、");
  return `舞台：${stage.name}
${renderStageEnvironmentForActor(state, current)}
角色：${actors}
${describeStageAnchorsSection(stage.anchors)}
可去：${moves.length === 0 ? "无" : moves.join("、")}${
    remembered.length === 0 ? "" : `\n记得封着：${remembered.join("、")}`
  }${
    canTeleport
      ? `
可传送（写对真名即可；下列是去过的、未禁传）：${teleportLines.length === 0 ? "无" : teleportLines}`
      : ""
  }`;
}

/**
 * 任务提示词「先弄清再动手」那一步的两组工具，组内顺序即提示词的顺序。
 *
 * 共同点：不受能力开关限制、不占本轮行动名额、不进公共事件流。区别是副作用——
 * 第一组查当前信息（`query` / `recall_self` 的命中条目另在落账时写入检索记忆）；
 * 第二组在计划落账时写自己的认知（`signatureNames` 与路线记忆）。
 *
 * 名字从工具定义取，不手抄一份：改名只改 `function.name`，提示词自动跟随。
 */
export const ACTOR_LOOKUP_TOOL_NAMES: readonly string[] = [
  ACTOR_TOOL_NAMES.lookStage,
  ACTOR_TOOL_NAMES.getSelf,
  ACTOR_TOOL_NAMES.getVisitedStages,
  ACTOR_TOOL_NAMES.query,
  ACTOR_TOOL_NAMES.recallSelf,
];

/** 只在落账时写自己认知的工具：查的时候不占名额，写的时候也不产生公共事件。 */
export const ACTOR_MEMORY_TOOL_NAMES: readonly string[] = [
  ACTOR_TOOL_NAMES.recallRoute,
  ACTOR_TOOL_NAMES.recognizeIdentity,
];

/**
 * 去过哪些舞台。顺序直接沿用 `state.visits`（并列时已按舞台序号兜底），
 * 这里不再重排，避开两处排序规则漂移。
 */
export function describeVisitedStages(
  state: GameStateSlice,
  actorId: string,
  currentStageId?: string,
): string {
  const visited = visitedStagesForActor(state, actorId);
  const lines =
    visited.length === 0
      ? "无"
      : visited
          .map((stage) => `${stage.name}${stage.id === currentStageId ? "（当前）" : ""}`)
          .join("\n");
  return `# 你去过的舞台
${lines}`;
}
