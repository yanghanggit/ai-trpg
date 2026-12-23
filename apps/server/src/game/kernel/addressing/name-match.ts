/** 名字匹配：NFKC + 小写归一化后搜索，按名字端点判词边界，结果映射回原文区间。 */

export type TextRange = {
  start: number;
  end: number;
};

export type NameMatcher = {
  find(name: string): TextRange[];
};

type BoundaryRule = {
  endpoint: RegExp;
  adjacent: RegExp;
};

/** 词边界规则；数字与拉丁字母同属词内字符，未登记的端点按子串匹配。 */
const WORD_BOUNDARIES: readonly BoundaryRule[] = [
  { endpoint: /\p{Script=Latin}/u, adjacent: /[\p{Script=Latin}\p{N}]/u },
  { endpoint: /\p{N}/u, adjacent: /[\p{Script=Latin}\p{N}]/u },
];

const COMBINING_MARK = /\p{M}/u;

type NormalizedText =
  | { normalized: string; linear: true }
  | { normalized: string; linear: false; starts: number[]; ends: number[] };

function normalizeForMatch(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

function charAt(text: string, index: number): string | undefined {
  const code = text.codePointAt(index);
  return code === undefined ? undefined : String.fromCodePoint(code);
}

function charBefore(text: string, index: number): string | undefined {
  if (index <= 0) {
    return undefined;
  }
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) {
      return text.slice(index - 2, index);
    }
  }
  return text[index - 1];
}

function isAscii(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) > 0x7f) {
      return false;
    }
  }
  return true;
}

function normalizeWithOffsets(text: string): NormalizedText {
  if (isAscii(text)) {
    return { normalized: text.toLowerCase(), linear: true };
  }
  const pieces: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  while (index < text.length) {
    const first = text.codePointAt(index);
    if (first === undefined) {
      break;
    }
    let end = index + (first > 0xffff ? 2 : 1);
    while (end < text.length) {
      const next = text.codePointAt(end);
      if (next === undefined || !COMBINING_MARK.test(String.fromCodePoint(next))) {
        break;
      }
      end += next > 0xffff ? 2 : 1;
    }
    const normalized = normalizeForMatch(text.slice(index, end));
    for (let unit = 0; unit < normalized.length; unit += 1) {
      pieces.push(normalized[unit] ?? "");
      starts.push(index);
      ends.push(end);
    }
    index = end;
  }
  return { normalized: pieces.join(""), linear: false, starts, ends };
}

function boundaryRuleFor(char: string | undefined): BoundaryRule | undefined {
  if (char === undefined) {
    return undefined;
  }
  return WORD_BOUNDARIES.find((rule) => rule.endpoint.test(char));
}

function respectsBoundary(normalized: string, start: number, end: number, needle: string): boolean {
  const leftRule = boundaryRuleFor(charAt(needle, 0));
  if (leftRule) {
    const before = charBefore(normalized, start);
    if (before !== undefined && leftRule.adjacent.test(before)) {
      return false;
    }
  }
  const rightRule = boundaryRuleFor(charBefore(needle, needle.length));
  if (rightRule) {
    const after = charAt(normalized, end);
    if (after !== undefined && rightRule.adjacent.test(after)) {
      return false;
    }
  }
  return true;
}

function originalRange(data: NormalizedText, start: number, end: number): TextRange {
  if (data.linear) {
    return { start, end };
  }
  return {
    start: data.starts[start] ?? start,
    end: data.ends[end - 1] ?? end,
  };
}

/** 固定一段文本的名字匹配器；同一段文本查多个名字时复用归一化结果。 */
export function createNameMatcher(text: string): NameMatcher {
  const data = normalizeWithOffsets(text);
  return {
    find(name: string): TextRange[] {
      const needle = normalizeForMatch(name);
      if (needle.length === 0) {
        return [];
      }
      const matches: TextRange[] = [];
      const seen = new Set<string>();
      let from = 0;
      while (from <= data.normalized.length - needle.length) {
        const found = data.normalized.indexOf(needle, from);
        if (found === -1) {
          break;
        }
        const end = found + needle.length;
        if (respectsBoundary(data.normalized, found, end, needle)) {
          const range = originalRange(data, found, end);
          const key = `${range.start}:${range.end}`;
          if (!seen.has(key)) {
            seen.add(key);
            matches.push(range);
          }
        }
        from = end;
      }
      return matches;
    },
  };
}

/** 找出文本里一个名字的出现区间；跨多个名字查询时用 `createNameMatcher`。 */
export function findNameMatches(text: string, name: string): TextRange[] {
  return createNameMatcher(text).find(name);
}
