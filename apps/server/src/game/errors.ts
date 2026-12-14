export type GameErrorCode =
  | "not_found"
  | "invalid_action"
  | "invalid_state"
  /** 客户端拿着旧视图做决定：重读之后就能继续，和「状态不允许」不是一回事。 */
  | "stale_view"
  | "dialogue_blocked"
  | "dialogue_audit_unavailable";

export class GameError extends Error {
  readonly code: GameErrorCode;

  constructor(code: GameErrorCode, message: string) {
    super(message);
    this.name = "GameError";
    this.code = code;
  }
}

/** 玩家对话被审核拒绝，或审核服务不可用；两种情况都不执行动作。 */
export class DialogueBlockedError extends GameError {
  /** 422 = 内容违规；503 = 审核不可用（fail closed）。 */
  readonly httpStatus: 422 | 503;
  readonly reason: string;
  readonly categories: readonly string[];
  readonly failureKind: string | undefined;
  readonly auditId: string;

  constructor(input: {
    httpStatus: 422 | 503;
    reason: string;
    categories: readonly string[];
    failureKind?: string;
    auditId: string;
  }) {
    super(
      input.httpStatus === 503 ? "dialogue_audit_unavailable" : "dialogue_blocked",
      input.reason,
    );
    this.name = "DialogueBlockedError";
    this.httpStatus = input.httpStatus;
    this.reason = input.reason;
    this.categories = input.categories;
    this.failureKind = input.failureKind;
    this.auditId = input.auditId;
  }
}

/** 日志与轨迹里的错误描述：非 Error 抛出物也要能落成一句可读的话。 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
