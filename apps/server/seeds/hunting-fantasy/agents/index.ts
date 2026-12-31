import { COMPACT_SPEC } from "../../agents/compact";
import type { WorldFunctions } from "../../world-function-prompts";
import { AFFIXES_SPEC } from "./affixes";
import { DIALOGUE_AUDIT_SPEC } from "./dialogue-audit";
import { STORY_SPEC } from "./story";

/**
 * 本题材的世界职能文本清单：键就是职能名，`WorldFunctions` 保证每个职能恰好一条。
 *
 * 只在这里做本世界口径到职能名的显式映射（压缩来自共享层）；类型、共享职责与
 * 装配排版归 `../../world-function-prompts`。
 */
export const WORLD_FUNCTIONS: WorldFunctions = {
  affixes: AFFIXES_SPEC,
  story: STORY_SPEC,
  compact: COMPACT_SPEC,
  dialogueAudit: DIALOGUE_AUDIT_SPEC,
};
