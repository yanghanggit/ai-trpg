import type { MessageVisibility } from "./message-payload";

/**
 * 只有当事人知道的 kind：耳语、跨舞台传音、偷窃与隐匿。
 *
 * 受众决定谁能看这条公共事件，与是否入账、是否写记忆无关；其余 kind 按舞台公开处理。
 */
const PRIVATE_KINDS: ReadonlySet<string> = new Set(["whisper", "call", "steal", "hide"]);

/** 一条公共事件的受众；`kind` 是唯一判据，行上不存这一列。 */
export function messageAudienceOf(kind: string): MessageVisibility {
  return PRIVATE_KINDS.has(kind) ? "private" : "stage";
}
