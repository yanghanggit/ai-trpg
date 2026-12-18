/**
 * 语言无关的词法 term：NFKC + 小写后按 Unicode 字母/数字分段，
 * 同时取整词与 2–3 字符 n-gram；不依赖语言专用的分词、词干或停用词。
 */
const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

export type LexicalTerm = {
  term: string;
  frequency: number;
};

export type LexicalTerms = {
  terms: LexicalTerm[];
  length: number;
};

export function extractLexicalTerms(text: string): LexicalTerms {
  const normalized = text.normalize("NFKC").toLowerCase();
  const tokens = normalized.match(TOKEN_PATTERN) ?? [];
  const frequencies = new Map<string, number>();
  let length = 0;
  const add = (term: string) => {
    frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    length += 1;
  };

  for (const token of tokens) {
    add(`w:${token}`);
    const chars = Array.from(token);
    for (let n = 2; n <= 3; n += 1) {
      for (let index = 0; index + n <= chars.length; index += 1) {
        add(`n${n}:${chars.slice(index, index + n).join("")}`);
      }
    }
  }

  return {
    terms: [...frequencies].map(([term, frequency]) => ({ term, frequency })),
    length,
  };
}
