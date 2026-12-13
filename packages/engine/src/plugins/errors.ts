/** 规则引擎本地的错误描述。 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
