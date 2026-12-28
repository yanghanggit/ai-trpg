import { GameError } from "../errors";

/** 见证模板可引用的引擎事实；文本段不解析花括号。 */
export const WITNESS_REFS = ["source", "target", "anchor", "item"] as const;

export type WitnessRef = (typeof WITNESS_REFS)[number];

export type WitnessSegment = { text: string } | { ref: WitnessRef };

export type WitnessTemplate = readonly WitnessSegment[];

const WITNESS_REF_SET = new Set<string>(WITNESS_REFS);

/** 解析分段见证模板；结构不合法时返回 null。 */
export function parseWitnessTemplate(raw: unknown): WitnessTemplate | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const template: WitnessSegment[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return null;
    }
    const keys = Object.keys(entry);
    if (keys.length !== 1) {
      return null;
    }
    const key = keys[0];
    if (key === undefined) {
      return null;
    }
    const value = (entry as Record<string, unknown>)[key];
    if (key === "text") {
      if (typeof value !== "string" || value.trim().length === 0) {
        return null;
      }
      template.push({ text: value });
      continue;
    }
    if (key === "ref") {
      if (typeof value !== "string" || !WITNESS_REF_SET.has(value)) {
        return null;
      }
      template.push({ ref: value as WitnessRef });
      continue;
    }
    return null;
  }
  return template;
}

export function hasWitnessRef(template: WitnessTemplate, ref: WitnessRef): boolean {
  return template.some((segment) => "ref" in segment && segment.ref === ref);
}

/** 只取文本段，供名字泄漏守卫检查。 */
export function witnessTemplateText(template: WitnessTemplate): string {
  return template
    .map((segment) => ("text" in segment ? segment.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}

export type WitnessValues = Partial<Record<WitnessRef, string>>;

export function renderWitnessTemplate(template: WitnessTemplate, values: WitnessValues): string {
  return template
    .map((segment) => {
      if ("text" in segment) {
        return segment.text;
      }
      const value = values[segment.ref];
      if (value === undefined) {
        throw new GameError("invalid_state", `见证模板缺少引用值: ${segment.ref}`);
      }
      return value;
    })
    .join("");
}
