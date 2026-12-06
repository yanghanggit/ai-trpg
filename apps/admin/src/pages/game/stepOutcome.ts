import type { TurnJobResult } from "@ai-trpg/api-client";

/**
 * 一步作业的收尾情况：模型没走终结工具时给一句话，正常就走 `undefined`。
 *
 * 落账不会因此失败——不调终结工具也会把最后一次写入落成回合，所以这一位只做提示，
 * 不参与「这一步算不算成功」的判断。
 */
export function stepWarning(result: TurnJobResult | null | undefined): string | undefined {
  if (result?.loopSuccess !== false) {
    return undefined;
  }
  return "模型没调用收尾工具，本轮落账的是最后一次暂存";
}
