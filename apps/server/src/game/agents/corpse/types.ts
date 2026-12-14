/** 一次条件推理的成果：写下的那段文字，或没生成时的原因。 */
export type ConditionOutcome = {
  ok: boolean;
  /** 没写下时为 null；外观照样渲染，只是没有细节。 */
  text: string | null;
  reason?: string;
};
