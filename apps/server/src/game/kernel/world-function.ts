/**
 * 世界职能：世界级单例，只有一份宪法文本，没有 memory。
 *
 * 例外是压缩——它作用于某个主体的记忆，而三类主体记住的东西不同（actor 是感知与认知、
 * stage 是环境仲裁、world 是通知与裁决），所以压缩按主体各有一份独立宪法，三类都必须存在。
 */
export const WORLD_FUNCTION_TYPES = [
  "affixes",
  "recap",
  "compact",
  "dialogueAudit",
  "statusEffectSettlement",
] as const;

export type WorldFunction = (typeof WORLD_FUNCTION_TYPES)[number];

/** 压缩按记忆主体分开的宪法键：三类主体各一份，运行时按主体直取，不做回落。 */
export const COMPACT_PROMPT_KEYS = ["compact.actor", "compact.stage", "compact.world"] as const;

export type CompactPromptKey = (typeof COMPACT_PROMPT_KEYS)[number];

/** 快照里实际存在的宪法键：非压缩职能一份，压缩按主体三份。 */
export const FUNCTION_PROMPT_KEYS = [
  "affixes",
  "recap",
  ...COMPACT_PROMPT_KEYS,
  "dialogueAudit",
  "statusEffectSettlement",
] as const;

export type FunctionPromptKey = (typeof FUNCTION_PROMPT_KEYS)[number];

/** 非压缩职能各一份宪法，压缩按记忆主体各一份。 */
export type FunctionPrompts = Record<FunctionPromptKey, string>;
