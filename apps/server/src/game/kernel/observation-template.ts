import { GameError } from "../errors";
import type { MessageAudience } from "./audience";

/** 观察模板可引用的引擎事实；文本段不解析花括号。 */
export const OBSERVATION_TEMPLATE_REFS = [
  "source",
  "target",
  "anchor",
  "item",
  "targetItem",
] as const;

export type ObservationTemplateRef = (typeof OBSERVATION_TEMPLATE_REFS)[number];

export type ObservationTemplateSegment = { text: string } | { ref: ObservationTemplateRef };

export type ObservationTemplate = readonly ObservationTemplateSegment[];

/** 观察模板与受众；结算与推理端共用。 */
export type ObservationOp = {
  template: ObservationTemplate;
  audience: MessageAudience;
};

const OBSERVATION_TEMPLATE_REF_SET = new Set<string>(OBSERVATION_TEMPLATE_REFS);

/** 解析分段观察模板；结构不合法时返回 null。 */
export function parseObservationTemplate(raw: unknown): ObservationTemplate | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const template: ObservationTemplateSegment[] = [];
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
      if (typeof value !== "string" || !OBSERVATION_TEMPLATE_REF_SET.has(value)) {
        return null;
      }
      template.push({ ref: value as ObservationTemplateRef });
      continue;
    }
    return null;
  }
  return template;
}

export function hasObservationTemplateRef(
  template: ObservationTemplate,
  ref: ObservationTemplateRef,
): boolean {
  return template.some((segment) => "ref" in segment && segment.ref === ref);
}

/** 只取文本段，供名字泄漏守卫检查。 */
export function observationTemplateText(template: ObservationTemplate): string {
  return template
    .map((segment) => ("text" in segment ? segment.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}

export type ObservationTemplateValues = Partial<Record<ObservationTemplateRef, string>>;

export function renderObservationTemplate(
  template: ObservationTemplate,
  values: ObservationTemplateValues,
): string {
  return template
    .map((segment) => {
      if ("text" in segment) {
        return segment.text;
      }
      const value = values[segment.ref];
      if (value === undefined) {
        throw new GameError("invalid_state", `观察模板缺少引用值: ${segment.ref}`);
      }
      return value;
    })
    .join("");
}
