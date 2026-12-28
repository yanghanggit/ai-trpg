/** 公共事件的受众：舞台公开，或只有当事人。 */
export type MessageAudience = "stage" | "private";

/**
 * 只有当事人知道的 kind：耳语、跨舞台传音、偷窃与隐匿。
 *
 * 受众决定谁能看这条公共事件，与是否入账、是否写记忆无关；其余 kind 按舞台公开处理。
 */
const PRIVATE_KINDS: ReadonlySet<string> = new Set(["whisper", "call", "steal", "hide"]);

/** 一条公共事件的受众；`kind` 是唯一判据，行上不存这一列。 */
export function messageAudienceOf(kind: string): MessageAudience {
  return PRIVATE_KINDS.has(kind) ? "private" : "stage";
}

/** 观察的收件范围：舞台内除发起者外的所有人，或只有某个角色。 */
export type ObservationAudience =
  | { readonly type: "stage" }
  | { readonly type: "private"; readonly actorId: string };

/** 舞台公开。 */
export const STAGE_WIDE: ObservationAudience = { type: "stage" };

/** 观察的收件范围是否覆盖这个观察者。 */
export function seesAudience(observerId: string, audience: ObservationAudience): boolean {
  return audience.type === "stage" || audience.actorId === observerId;
}
