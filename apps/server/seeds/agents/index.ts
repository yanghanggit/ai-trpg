import type { WorldFunctions } from "../world-function-prompts";
import { AFFIXES_SPEC } from "./affixes";
import { COMPACT_SPEC } from "./compact";
import { DIALOGUE_AUDIT_SPEC } from "./dialogue-audit";
import { RECAP_SPEC } from "./recap";

/**
 * 共享的世界职能文本清单：键就是职能名，`WorldFunctions` 保证每个职能恰好一条。
 *
 * 各职能口径都与题材无关；题材风格由 `campaignSetting` 与运行时内容携带。
 */
export const WORLD_FUNCTIONS: WorldFunctions = {
  affixes: AFFIXES_SPEC,
  recap: RECAP_SPEC,
  compact: COMPACT_SPEC,
  dialogueAudit: DIALOGUE_AUDIT_SPEC,
};
