/** 一条签名称呼：观察者当前把某个签名叫作什么；名字不要求是真名。 */
export type SignatureNameState = {
  observerActorId: string;
  signatureId: string;
  name: string;
  /** 观察者自己写的注释；只用于回想「为什么这么叫他」，不参与寻址与展示遮蔽。 */
  note: string;
  /** 这条称呼从哪来：内容预设，还是角色自己起的。 */
  source: SignatureNameSource;
  /**
   * 写这条称呼时所在的舞台；内容预设为 null。
   *
   * 同一「观察者 × 签名」只有一条当前名字，改名会覆盖它——所以这里是**最近一次**下笔的
   * 舞台，不是第一次认得的时机。
   */
  learnedStageId: string | null;
};

/** 称呼的来源：内容预设与角色自己改写。 */
export type SignatureNameSource = "content" | "self";

/** 一条称呼认知落进记忆的句子。 */
export function identityCognitionText(entry: {
  targetSignatureSeq: number;
  name: string;
  note: string;
}): string {
  const base = `你把目标序号 ${entry.targetSignatureSeq} 记作「${entry.name}」。`;
  return entry.note.length === 0 ? base : `${base}（注释：${entry.note}）`;
}
