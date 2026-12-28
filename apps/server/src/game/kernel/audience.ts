/** 公共事件的受众：舞台公开，或只有当事人。按 `kind` 派生，不存列。 */
export type MessageAudience = "stage" | "private";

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
