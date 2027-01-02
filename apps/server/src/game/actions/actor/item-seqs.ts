import { GameError } from "../../errors";
import { type ItemSeq, parseItemSeq } from "../../kernel/addressing/refs";

/** 一串道具序号：必须是数组、每项正整数、不重复；批量动作共用这一份判据。 */
export function parseItemSeqList(raw: unknown, label: string): ItemSeq[] {
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", `${label} 的 itemSeqs 必须是道具序号数组`);
  }
  const seqs = raw.map((value) => parseItemSeq(value, `${label} 的 itemSeqs`));
  if (new Set(seqs).size !== seqs.length) {
    throw new GameError("invalid_action", `${label} 的 itemSeqs 不能重复`);
  }
  return seqs;
}
