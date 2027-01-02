import { parseSignatureSeq, type SignatureSeq } from "../../kernel/addressing/refs";

/** 工具参数里的整数目标；enum 限定当前可选范围。 */
export function targetSeqSchema(seqs: readonly SignatureSeq[], description: string) {
  return {
    type: "integer",
    description,
    ...(seqs.length > 0 ? { enum: [...seqs] } : {}),
  };
}

/** 解析 `targetSignatureSeq` 参数。 */
export function parseTargetSeq(args: Record<string, unknown>, label: string): SignatureSeq {
  return parseSignatureSeq(args.targetSignatureSeq, `${label} 的 targetSignatureSeq`);
}
