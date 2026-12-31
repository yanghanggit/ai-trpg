import { COMPACT_SPEC } from "../../agents/compact";
import { DIALOGUE_AUDIT_SPEC } from "../../agents/dialogue-audit";
import { RECAP_SPEC } from "../../agents/recap";
import type { WorldFunctions } from "../../world-function-prompts";
import { AFFIXES_SPEC } from "./affixes";

/**
 * 战役的世界职能文本清单：键就是职能名，`WorldFunctions` 保证每个职能恰好一条。
 *
 * 只留本战役有题材差异的口径；压缩、回顾与对话审核来自共享层。
 */
export const WORLD_FUNCTIONS: WorldFunctions = {
  affixes: AFFIXES_SPEC,
  recap: RECAP_SPEC,
  compact: COMPACT_SPEC,
  dialogueAudit: DIALOGUE_AUDIT_SPEC,
};
