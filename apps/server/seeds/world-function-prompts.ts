import {
  type FunctionPromptKey,
  type FunctionPrompts,
  WORLD_FUNCTION_TYPES,
  type WorldFunction,
} from "../src/game/kernel/world-function";
import { MEMORY_OWNER_TYPES, type MemoryOwnerType } from "../src/game/memory/types";

/**
 * 世界职能的内容装配：类型、共享职责与排版只在这里定义一次。
 *
 * 各职能只提供自己的口径（`profile` / `constraints`）；压缩按记忆主体三类各写一份完整口径。
 * 职能名、职责与 system prompt 的段落顺序属于所有题材共有的形状，不随内容家族重复。
 */
export type FunctionText = {
  /** 口径：这件事在这个世界里怎么判、写到什么尺度、哪些专名要保住。 */
  profile: string;
  /** 不可协商的约束：说错了会真的出错的边界。能被 schema 或守卫强制的，不在这里复述。 */
  constraints?: string;
};

export type WorldFunctionSpec = FunctionText & {
  /** 中文名，只用于提示词。 */
  label: string;
  /** 职责：产出什么。不写工具名、参数与读取顺序。 */
  duty: string;
};

/** 压缩的口径按记忆主体三类都必须写全；展开时每类生成一份完整宪法。 */
export type CompactFunctionSpec = {
  label: string;
  duty: string;
  /** 按记忆主体的完整口径：三类都必填，没有就编译失败，不靠运行时回落。 */
  owners: Record<MemoryOwnerType, FunctionText>;
};

/** 职能名到它的文本；缺一个职能或压缩缺任一主体口径都是编译错误。 */
export type WorldFunctions = {
  [K in Exclude<WorldFunction, "compact">]: WorldFunctionSpec;
} & {
  compact: CompactFunctionSpec;
};

const WORLD_FUNCTION_BASES = {
  affixes: {
    label: "词缀判定",
    duty: "判定一次词缀触发带来了什么后果，并按这个世界的因果写出旁人看得见的变化。",
  },
  recap: {
    label: "本局回顾",
    duty: "把这局已经发生过的事实整理成一段完整的回顾，读起来像这个世界里的人写下的记述。",
  },
  compact: {
    label: "记忆压缩",
    duty: "把一段即将超长的记忆压成一段更短的私有记忆，留下后续回合仍然要用的东西。",
  },
  dialogueAudit: {
    label: "玩家对话审核",
    duty: "判断一句玩家台词能不能进入这个世界，并给出可以直接展示给玩家的理由。",
  },
  statusEffectSettlement: {
    label: "状态效果结算",
    duty: "按每条状态效果自己的规则文本，判定它这一回合是否从当事人身上离场。",
  },
} satisfies Record<WorldFunction, { label: string; duty: string }>;

/** 用共享职能身份与本职能的口径拼出一份完整职能文本。 */
export function worldFunctionSpec(
  fn: Exclude<WorldFunction, "compact">,
  definition: FunctionText,
): WorldFunctionSpec {
  return { ...WORLD_FUNCTION_BASES[fn], ...definition };
}

/** 压缩的完整定义：三类主体各一份口径，缺一即编译失败。 */
export function compactFunctionSpec(definition: {
  owners: Record<MemoryOwnerType, FunctionText>;
}): CompactFunctionSpec {
  return { ...WORLD_FUNCTION_BASES.compact, ...definition };
}

/** 装配所需的、来自世界前提与全局规则的输入。 */
export type WorldFunctionSource = {
  worldPremise: string;
  globalRules: string;
};

/**
 * 拼装一个职能的宪法：把它自己的文本与世界前提、全局规则合成完整 system prompt。
 * 排版只此一处；装配层用同一份来源一次渲染，剧本不再自行装配。
 */
export function renderFunctionPrompt(spec: WorldFunctionSpec, source: WorldFunctionSource): string {
  const tail = spec.constraints === undefined ? "" : `\n\n${spec.constraints}`;
  return `# ${spec.label}

你是这个世界的一项职能：${spec.label}。

## 职责

${spec.duty}

## 世界前提

${source.worldPremise}

## 全局规则

${source.globalRules}

## 本职能

${spec.profile}${tail}`;
}

/** 把一套职能文本逐个装配成 `FunctionPrompts`；压缩按三类主体各生成一份。 */
export function renderFunctionPrompts(
  specs: WorldFunctions,
  source: WorldFunctionSource,
): FunctionPrompts {
  const prompts = {} as Record<FunctionPromptKey, string>;
  for (const fn of WORLD_FUNCTION_TYPES) {
    if (fn === "compact") {
      continue;
    }
    prompts[fn] = renderFunctionPrompt(specs[fn], source);
  }
  for (const ownerType of MEMORY_OWNER_TYPES) {
    const spec = { ...specs.compact, ...specs.compact.owners[ownerType] };
    prompts[`compact.${ownerType}` as const] = renderFunctionPrompt(spec, source);
  }
  return prompts;
}
