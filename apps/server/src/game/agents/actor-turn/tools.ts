import { ACTOR_TOOL_NAMES } from "./tool-names";

/**
 * actor 回合的工具契约：查询、称呼与终结，以及它们各自的解析器与结果渲染。
 *
 * 与 stage / world 的 `tools.ts` 同层：这里只管模型看得见的形状、就地校验，
 * 以及该工具把自己读到的东西渲染成什么文本。动作工具不在这里——它们与玩家入口
 * 共用，留在 `actions/actor/*`；调度表在 `actions/actor/registry.ts`，编排见 `./prompt.ts`。
 *
 * 零参的工具也写成 builder、不导出共享常量：工具形状按回合装配，参数里带本回合的
 * 可见范围。判据与代价见 `docs/agents.md` 的「工具构造」。
 */

import { GAMEPLAY_RULES } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { STAT_LABELS } from "@ai-trpg/engine/stats";
import type { ToolDefinition } from "../../../llm/types";
import type { RagSearchResult } from "../../../rag/types";
import { itemSeqListSchema } from "../../actions/actor/item-targets";
import type { ActorWithStage } from "../../actor-state/locate";
import { perceivedActorsFor } from "../../actor-state/perception";
import { visitedStagesForActor } from "../../actor-state/visit";
import { GameError } from "../../errors";
import {
  describeEquipment,
  describeObservedItemDetail,
  describeOwnItemDetail,
  describeOwnItemIndex,
} from "../../item-state/describe";
import type { ActorState } from "../../kernel/actor-state";
import { addressLookupFor } from "../../kernel/addressing/projection";
import {
  type ItemSeq,
  parseItemSeq,
  parseSignatureName,
  parseSignatureNote,
  parseSignatureSeq,
  type SignatureSeq,
  UNNAMED_STAGE_LABEL,
} from "../../kernel/addressing/refs";
import type { GameStateSlice } from "../../kernel/game-state";
import type { ItemChoice } from "../../kernel/item-state";
import {
  describeStatusEffect,
  describeStatusEffectDuration,
  STATUS_EFFECT_LABEL,
} from "../../kernel/status-effects";
import { isAlive } from "../../lookup";
import type { RouteQuestion } from "../../route-recall/types";
import { combatReadoutOf } from "../../values/readout";
import { describeActorRosterDetail, visibleStageItemsForActor } from "./observed-stage";

export const SELF_SECTIONS = [
  "appearance",
  "stats",
  "equipment",
  "statusEffects",
  "items",
] as const;
export type SelfSection = (typeof SELF_SECTIONS)[number];

export function buildGetSelfTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.getSelf,
      description:
        "查看自身信息的索引：外观、完整数值、存活与隐匿状态、穿戴槽（带道具序号）、状态效果名单（带剩余时长）与全部道具索引（名称、道具序号、种类、数量、已穿戴、可借出的动作）。sections 可只取需要的块，省略则全部返回。环境段只给一行核心读数；道具细节（外观、描述、读数、动作对应的词缀文本）与状态效果说明用 get_self_detail 查。数值里的力量与敏捷是源属性（含穿戴加成）；伤害与格挡是结算口径的现值：力量换算成伤害，再加上装备的伤害；格挡全部来自穿戴的装备。敏捷只影响回合顺位。这些是结算的读数，不是面板上限。只读。",
      parameters: {
        type: "object",
        properties: {
          sections: {
            type: "array",
            items: { type: "string", enum: [...SELF_SECTIONS] },
            minItems: 1,
            description:
              "要取用的索引块：appearance（外观）、stats（数值）、equipment（穿戴）、statusEffects（状态效果名单）、items（道具索引）；省略则全给",
          },
        },
        required: [],
      },
    },
  };
}

export function buildGetSelfDetailTool(
  items: readonly ItemChoice[],
  statusEffectNames: readonly string[],
): ToolDefinition {
  const properties: Record<string, unknown> = {};
  if (items.length > 0) {
    properties.itemSeqs = itemSeqListSchema(items, "要展开细节的自身道具序号（可多个）", {
      minItems: 1,
    });
  }
  if (statusEffectNames.length > 0) {
    properties.statusEffectNames = {
      type: "array",
      items: { type: "string", enum: [...statusEffectNames] },
      minItems: 1,
      description: `要展开细节的状态效果名（可多个）；可选：${statusEffectNames.join("、")}`,
    };
  }
  const available =
    items.length === 0 && statusEffectNames.length === 0
      ? "你身上没有可展开的道具，也没有状态效果。"
      : "至少给一项；只读。";
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.getSelfDetail,
      description: `查看自身信息的细节：按道具序号展开单件道具（外观、描述、非零读数、可借出的动作与该动作声明的词缀文本），按状态效果名展开效果说明（时长、属性调整、每回合结算与外观）。${available}`,
      parameters: {
        type: "object",
        properties,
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
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 20 },
            minItems: 2,
            maxItems: 4,
            description:
              '检索关键词：2～4 个名词或短语，各写成数组里的一项，例如 ["旧事", "关系"]；不要写整句提问，也不要询问角色秘密或当前状态',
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
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 20 },
            minItems: 2,
            maxItems: 4,
            description:
              '检索关键词：2～4 个名词或短语，各写成数组里的一项，例如 ["旧事", "关系"]；不要写整句提问，也不要询问当前状态',
          },
        },
        required: ["keywords"],
      },
    },
  };
}

/** 解析检索关键词：把字符串数组合并成空格分隔的检索串；类型不对按契约报错。 */
export function parseKeywords(args: Record<string, unknown>): string {
  const raw = args.keywords;
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", 'keywords 需要字符串数组，例如 ["旧事", "关系"]');
  }
  const terms: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.trim().length === 0) {
      throw new GameError("invalid_action", "keywords 的每一项都要是非空字符串");
    }
    terms.push(item.trim());
  }
  if (terms.length === 0) {
    throw new GameError("invalid_action", "keywords 不能为空");
  }
  return terms.join(" ");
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

export function buildFinishActorTurnTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.finishTurn,
      description: "终结本回合：已暂存的行动与认知更新按此落账。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

/**
 * 当前舞台的角色与道具定点细节：不收舞台名，参数只能是本回合可见范围里的序号。
 *
 * 参数里只带可见候选枚举；越界（别的舞台、隐匿角色、活人随身道具）由渲染期再拒绝一次。
 */
export function buildActorLookStageTool(
  actorSeqs: readonly SignatureSeq[],
  items: readonly ItemChoice[],
): ToolDefinition {
  const properties: Record<string, unknown> = {};
  if (actorSeqs.length > 0) {
    properties.actors = {
      type: "array",
      items: { type: "integer", enum: [...actorSeqs] },
      minItems: 1,
      description: `要查看细节的同舞台可见角色目标序号（可多个）；可选：${actorSeqs.join("、")}`,
    };
  }
  if (items.length > 0) {
    properties.items = itemSeqListSchema(
      items,
      "要查看细节的舞台道具序号（区域/通路挂载、布景与尸体掉落道具，可多个）",
      { minItems: 1 },
    );
  }
  const available =
    actorSeqs.length === 0 && items.length === 0
      ? "当前舞台没有可定点查看的角色或道具。"
      : "两个参数至少给一个，都可传多个。";
  const boundary = "只看得到本舞台，看不了别的舞台。只读。";
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.lookStage,
      description: `定点查看你所在舞台的角色或道具细节：角色给出可见外观、可见穿戴与尸体掉落道具完整道具行，道具给出外观、描述、数值与可用动作。${available}${boundary}`,
      parameters: {
        type: "object",
        properties,
        required: [],
      },
    },
  };
}

export type LookStageSelection = { actorSeqs: SignatureSeq[]; itemSeqs: ItemSeq[] };

function optionalSeqList<T extends number>(
  raw: unknown,
  label: string,
  parse: (value: unknown, label: string) => T,
): T[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", `${label} 需要数组`);
  }
  if (raw.length === 0) {
    throw new GameError("invalid_action", `${label} 不能为空`);
  }
  const seqs = raw.map((value) => parse(value, label));
  if (new Set(seqs).size !== seqs.length) {
    throw new GameError("invalid_action", `${label} 不能重复`);
  }
  return seqs;
}

export function parseLookStage(args: Record<string, unknown>): LookStageSelection {
  const label = ACTOR_TOOL_NAMES.lookStage;
  return {
    actorSeqs: optionalSeqList(args.actors, `${label} 的 actors`, parseSignatureSeq),
    itemSeqs: optionalSeqList(args.items, `${label} 的 items`, parseItemSeq),
  };
}

export type SelfDetailSelection = { itemSeqs: ItemSeq[]; statusEffectNames: string[] };

function optionalNameList(raw: unknown, label: string): string[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", `${label} 需要字符串数组`);
  }
  if (raw.length === 0) {
    throw new GameError("invalid_action", `${label} 不能为空`);
  }
  const names: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new GameError("invalid_action", `${label} 的每一项都要是非空字符串`);
    }
    names.push(value.trim());
  }
  if (new Set(names).size !== names.length) {
    throw new GameError("invalid_action", `${label} 不能重复`);
  }
  return names;
}

export function parseSelfDetail(args: Record<string, unknown>): SelfDetailSelection {
  const label = ACTOR_TOOL_NAMES.getSelfDetail;
  return {
    itemSeqs: optionalSeqList(args.itemSeqs, `${label} 的 itemSeqs`, parseItemSeq),
    statusEffectNames: optionalNameList(args.statusEffectNames, `${label} 的 statusEffectNames`),
  };
}

export function parseSelfSections(args: Record<string, unknown>): readonly SelfSection[] {
  const raw = args.sections;
  if (raw === undefined) {
    return SELF_SECTIONS;
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new GameError("invalid_action", "sections 需要非空数组");
  }
  const sections: SelfSection[] = [];
  for (const value of raw) {
    if (typeof value !== "string" || !SELF_SECTIONS.includes(value as SelfSection)) {
      throw new GameError("invalid_action", `sections 只能取：${SELF_SECTIONS.join("、")}`);
    }
    const section = value as SelfSection;
    if (sections.includes(section)) {
      throw new GameError("invalid_action", `sections 不能重复: ${section}`);
    }
    sections.push(section);
  }
  return sections;
}

/**
 * 记下一个签名的当前名字。
 *
 * 名字是观察者的认知，不要求是真名；同一个目标序号再次调用会覆盖旧名字与旧注释。
 * 注释是你自己的备注（凭什么对上号），只用于以后回想；不写就清空。
 * 它只改自己的记忆，不产生公共事件，也不占行动名额。
 */
export function buildRecognizeIdentityTool(targetSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTOR_TOOL_NAMES.recognizeIdentity,
      description: `把某个目标序号记成你认得的名字，可以顺手写一句注释备查。

同一个目标序号再次记录会覆盖旧名字与旧注释。它只写进你自己的记忆。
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
          note: {
            type: "string",
            description:
              "可选注释：你凭什么把这个人对上号（自称、长相、听谁提过、你的猜测）；不写或写空会清空旧注释",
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
  note: string;
} {
  return {
    targetSignatureSeq: parseSignatureSeq(
      args.targetSignatureSeq,
      `${ACTOR_TOOL_NAMES.recognizeIdentity} 的 targetSignatureSeq`,
    ),
    name: parseSignatureName(args.name),
    note: parseSignatureNote(args.note),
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
  return `角色：${actor.name}
HP：${actor.hp}/${readout.stats.maxHp}
${STAT_LABELS.strength}：${readout.sources.strength}
${STAT_LABELS.agility}：${readout.sources.agility}
${STAT_LABELS.damage}：${readout.stats.damage}
${STAT_LABELS.block}：${readout.stats.block}
状态：${isAlive(actor) ? "存活" : "已死亡"}${actor.concealed ? "（隐匿）" : ""}`;
}

/** 自身信息索引：按 sections 取块拼装，省略则返回全部。 */
export function describeSelf(
  actor: ActorState,
  rules: GameplayRules = GAMEPLAY_RULES,
  sections: readonly SelfSection[] = SELF_SECTIONS,
): string {
  const chosen = new Set(sections);
  const blocks: string[] = [];
  if (chosen.has("appearance")) {
    blocks.push(`外观：${actor.appearance.text}`);
  }
  if (chosen.has("stats")) {
    blocks.push(describeStats(actor, rules));
  }
  if (chosen.has("equipment")) {
    blocks.push(describeEquipment(actor));
  }
  if (chosen.has("statusEffects")) {
    const statusEffects = actor.statusEffects.map(
      (statusEffect) => `${statusEffect.name}（${describeStatusEffectDuration(statusEffect)}）`,
    );
    blocks.push(
      `${STATUS_EFFECT_LABEL}：${statusEffects.length === 0 ? "无" : statusEffects.join("、")}`,
    );
  }
  if (chosen.has("items")) {
    blocks.push(describeOwnItemIndex(actor));
  }
  return blocks.join("\n");
}

/** 自身信息细节：展开选中的道具词缀与状态效果说明。 */
export function describeSelfDetail(
  actor: ActorState,
  selection: SelfDetailSelection,
  rules: GameplayRules = GAMEPLAY_RULES,
): string {
  if (selection.itemSeqs.length === 0 && selection.statusEffectNames.length === 0) {
    if (actor.items.length === 0 && actor.statusEffects.length === 0) {
      return "你身上没有可展开的道具，也没有状态效果。";
    }
    throw new GameError(
      "invalid_action",
      `${ACTOR_TOOL_NAMES.getSelfDetail} 需要 itemSeqs 或 statusEffectNames 至少一项`,
    );
  }
  const sections: string[] = [];
  if (selection.itemSeqs.length > 0) {
    const lines = selection.itemSeqs.map((seq) => {
      const item = actor.items.find((candidate) => candidate.seq === seq);
      if (item === undefined) {
        throw new GameError("invalid_action", `道具不在你身上: ${seq}`);
      }
      return describeOwnItemDetail(actor, item, rules);
    });
    sections.push(`# 道具细节\n${lines.join("\n")}`);
  }
  if (selection.statusEffectNames.length > 0) {
    const lines = selection.statusEffectNames.map((name) => {
      const statusEffect = actor.statusEffects.find((candidate) => candidate.name === name);
      if (statusEffect === undefined) {
        throw new GameError("invalid_action", `你没有这个状态效果: ${name}`);
      }
      return `- ${describeStatusEffect(statusEffect)}`;
    });
    sections.push(`# 状态效果细节\n${lines.join("\n")}`);
  }
  return sections.join("\n\n");
}

/** 舞台定点细节：只读当前舞台，参数只能指向本回合可见的角色与道具，越界直接拒绝。 */
export function describeStageForActor(
  state: GameStateSlice,
  current: ActorWithStage,
  selection: LookStageSelection,
): string {
  const stage = current.stage;
  const address = addressLookupFor(state, current.actor, stage);
  const visibleActors = perceivedActorsFor(stage, current.actor.id).filter(
    (actor) => actor.id !== current.actor.id,
  );
  const actorBySeq = new Map(visibleActors.map((actor) => [actor.signature.seq as number, actor]));
  const visibleItems = visibleStageItemsForActor(current, visibleActors);
  if (visibleActors.length === 0 && visibleItems.length === 0) {
    return "当前舞台没有可定点查看的角色或道具细节。";
  }
  if (selection.actorSeqs.length === 0 && selection.itemSeqs.length === 0) {
    throw new GameError(
      "invalid_action",
      `${ACTOR_TOOL_NAMES.lookStage} 需要 actors 或 items 至少一项`,
    );
  }
  const itemBySeq = new Map(visibleItems.map((item) => [item.seq as number, item]));
  const sections: string[] = [];
  if (selection.actorSeqs.length > 0) {
    const actors = selection.actorSeqs.map((seq) => {
      const actor = actorBySeq.get(seq);
      if (actor === undefined) {
        throw new GameError("invalid_action", `目标序号不在当前舞台可见角色里: ${seq}`);
      }
      return actor;
    });
    sections.push(`# 角色细节\n${describeActorRosterDetail(actors, address)}`);
  }
  if (selection.itemSeqs.length > 0) {
    const lines = selection.itemSeqs.map((seq) => {
      const item = itemBySeq.get(seq);
      if (item === undefined) {
        throw new GameError("invalid_action", `道具序号不在当前舞台可见道具里: ${seq}`);
      }
      return describeObservedItemDetail(item);
    });
    sections.push(`# 道具细节\n${lines.join("\n")}`);
  }
  return sections.join("\n\n");
}

/**
 * 任务提示词「先弄清再动手」那一步的两组工具，组内顺序即提示词的顺序。
 *
 * 共同点：不受能力开关限制、不占本回合行动名额、不进公共事件流。区别是副作用——
 * 第一组查当前信息（`query` / `recall_self` 的命中条目另在落账时写入检索记忆）；
 * 第二组在计划落账时写自己的认知（`signatureNames` 与路线记忆）。
 *
 * 名字从工具定义取，不手抄一份：改名只改 `function.name`，提示词自动跟随。
 */
export const ACTOR_LOOKUP_TOOL_NAMES: readonly string[] = [
  ACTOR_TOOL_NAMES.lookStage,
  ACTOR_TOOL_NAMES.getSelf,
  ACTOR_TOOL_NAMES.getSelfDetail,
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
