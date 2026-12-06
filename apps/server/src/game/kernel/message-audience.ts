import type { MessageVisibility } from "./types";

/**
 * 只有当事人知道的 kind：耳语、跨舞台传音、偷窃。
 *
 * 其余 kind 一律按舞台公开处理，所以新增一个私有动作时要登记在这里。
 */
const PRIVATE_KINDS: ReadonlySet<string> = new Set(["whisper", "call", "steal"]);

/** 一条公共事件的受众；`kind` 是唯一判据，行上不存这一列。 */
export function messageAudienceOf(kind: string): MessageVisibility {
  return PRIVATE_KINDS.has(kind) ? "private" : "stage";
}
