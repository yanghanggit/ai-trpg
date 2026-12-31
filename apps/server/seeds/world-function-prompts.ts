import type {
  FunctionPrompts,
  FunctionPromptVariant,
  WorldFunction,
} from "../src/game/kernel/world-function";
import type { MemoryOwnerType } from "../src/game/memory/types";

/**
 * 世界职能的内容装配：类型、共享职责与排版只在这里定义一次。
 *
 * 各题材只提供自己的口径（`profile` / `constraints` / `variants`）；职能名、职责与
 * system prompt 的段落顺序属于所有题材共有的形状，不随战役重复。
 */
export type WorldFunctionSpec = {
  /** 中文名，只用于提示词。 */
  label: string;
  /** 职责：产出什么。不写工具名、参数与读取顺序。 */
  duty: string;
  /** 口径：这件事在这个世界里怎么判、写到什么尺度、哪些专名要保住。 */
  profile: string;
  /** 不可协商的约束：说错了会真的出错的边界。能被 schema 或守卫强制的，不在这里复述。 */
  constraints?: string;
  /**
   * 按记忆主体细分的口径：只覆盖 `profile` 与 `constraints`，职责与排版共用。
   *
   * 目前只有压缩需要——三类主体记住的东西不同，值得留下的也就不一样。
   */
  variants?: Partial<Record<MemoryOwnerType, { profile?: string; constraints?: string }>>;
};

/** 职能名到它的文本；缺一个职能就是编译错误，不用等到运行时才发现。 */
export type WorldFunctions = Record<WorldFunction, WorldFunctionSpec>;

/** 各题材借共享职责写出自己那份职能文本时的输入。 */
export type WorldFunctionDefinition = Pick<
  WorldFunctionSpec,
  "profile" | "constraints" | "variants"
>;

const WORLD_FUNCTION_BASES = {
  affixes: {
    label: "词缀判定",
    duty: "判定一次词缀触发带来了什么后果，并按这个世界的因果写出旁人看得见的变化。",
  },
  story: {
    label: "故事整理",
    duty: "把这局已经发生过的事实整理成一段完整的故事，读起来像这个世界里的人写下的记述。",
  },
  compact: {
    label: "记忆压缩",
    duty: "把一段即将超长的记忆压成一段更短的私有记忆，留下后续回合仍然要用的东西。",
  },
  dialogueAudit: {
    label: "玩家对话审核",
    duty: "判断一句玩家台词能不能进入这个世界，并给出可以直接展示给玩家的理由。",
  },
} satisfies Record<WorldFunction, Pick<WorldFunctionSpec, "label" | "duty">>;

/** 用共享职能身份与本题材的口径拼出一份完整职能文本。 */
export function worldFunctionSpec(
  fn: WorldFunction,
  definition: WorldFunctionDefinition,
): WorldFunctionSpec {
  return { ...WORLD_FUNCTION_BASES[fn], ...definition };
}

/** 装配所需的、来自战役与本局的输入。 */
export type WorldFunctionSource = {
  campaignSetting: string;
  globalRules: string;
};

/**
 * 拼装一个职能的宪法：把它自己的文本与这一局的设定、全局规则合成一份完整 system prompt。
 *
 * 排版只此一处；谁在、以什么顺序装配，由剧本调用 `renderFunctionPrompts` 一次写出来。
 */
export function renderFunctionPrompt(spec: WorldFunctionSpec, source: WorldFunctionSource): string {
  const tail = spec.constraints === undefined ? "" : `\n\n${spec.constraints}`;
  return `# ${spec.label}

你是这个世界的一项职能：${spec.label}。

## 职责

${spec.duty}

## 战役设定

${source.campaignSetting}

## 全局规则

${source.globalRules}

## 本职能

${spec.profile}${tail}`;
}

/** 把一套职能文本逐个装配成 `FunctionPrompts`；携带变体的职能一并装配。 */
export function renderFunctionPrompts(
  specs: WorldFunctions,
  source: WorldFunctionSource,
): FunctionPrompts {
  const prompts = {} as FunctionPrompts;
  for (const [fn, spec] of Object.entries(specs) as [WorldFunction, WorldFunctionSpec][]) {
    prompts[fn] = renderFunctionPrompt(spec, source);
    for (const [ownerType, variant] of Object.entries(spec.variants ?? {})) {
      prompts[`${fn}.${ownerType}` as FunctionPromptVariant] = renderFunctionPrompt(
        { ...spec, ...variant },
        source,
      );
    }
  }
  return prompts;
}
