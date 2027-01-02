import { GameError } from "../../errors";

/** 结构化引用：本局内唯一的签名序号、舞台序号与道具序号。 */

export type SignatureSeq = number & { readonly __brand: "SignatureSeq" };
export type StageSeq = number & { readonly __brand: "StageSeq" };
export type ItemSeq = number & { readonly __brand: "ItemSeq" };

/** 未命名/重名角色与未到访舞台的展示占位。 */
export const UNNAMED_ACTOR_LABEL = "未命名者";
export const UNNAMED_STAGE_LABEL = "未探明地点";

function positiveInteger(value: unknown, label: string, code: "invalid_action" | "invalid_state") {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new GameError(code, `${label}必须是正整数`);
  }
  return value;
}

/** 解析动作参数中的签名序号。 */
export function parseSignatureSeq(raw: unknown, label = "targetSignatureSeq"): SignatureSeq {
  return positiveInteger(raw, label, "invalid_action") as SignatureSeq;
}

/** 解析动作参数中的舞台序号。 */
export function parseStageSeq(raw: unknown, label = "targetStageSeq"): StageSeq {
  return positiveInteger(raw, label, "invalid_action") as StageSeq;
}

/** 解析动作参数中的道具序号。 */
export function parseItemSeq(raw: unknown, label = "itemSeq"): ItemSeq {
  return positiveInteger(raw, label, "invalid_action") as ItemSeq;
}

/** 状态里的签名序号转 branded；不合法抛状态错误。 */
export function signatureSeqOf(value: number): SignatureSeq {
  return positiveInteger(value, "签名序号", "invalid_state") as SignatureSeq;
}

/** 状态里的舞台序号转 branded；不合法抛状态错误。 */
export function stageSeqOf(value: number): StageSeq {
  return positiveInteger(value, "舞台序号", "invalid_state") as StageSeq;
}

/** 状态里的道具序号转 branded；不合法抛状态错误。 */
export function itemSeqOf(value: number): ItemSeq {
  return positiveInteger(value, "道具序号", "invalid_state") as ItemSeq;
}

export function parseSignatureName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name.length === 0) {
    throw new GameError("invalid_action", "name 不能为空");
  }
  if (/\p{Cc}/u.test(name)) {
    throw new GameError("invalid_action", "name 不能包含控制字符");
  }
  return name;
}

/** 称呼注释的长度上限，按 Unicode 码点计。 */
export const SIGNATURE_NOTE_MAX_CHARS = 200;

/** 解析称呼注释：省略当空串；只拦非字符串、控制字符与超长。 */
export function parseSignatureNote(raw: unknown): string {
  if (raw === undefined || raw === null) {
    return "";
  }
  if (typeof raw !== "string") {
    throw new GameError("invalid_action", "note 必须是字符串");
  }
  const note = raw.trim();
  if (/\p{Cc}/u.test(note)) {
    throw new GameError("invalid_action", "note 不能包含控制字符");
  }
  if ([...note].length > SIGNATURE_NOTE_MAX_CHARS) {
    throw new GameError("invalid_action", `note 不能超过 ${SIGNATURE_NOTE_MAX_CHARS} 字`);
  }
  return note;
}
