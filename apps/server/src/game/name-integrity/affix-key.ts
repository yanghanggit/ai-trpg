import type { Affix } from "../kernel/types";
import { normalizeEntityName } from "./normalize";

/** 词缀没有内容 key；名字与规则文本相同即同一个定义。 */
export function affixDefinitionKey(affix: Affix): string {
  return `affix:${stableJson({
    name: normalizeEntityName(affix.name),
    content: affix.content,
    mode: affix.mode ?? "static",
    ops: affix.ops ?? [],
  })}`;
}

/** 键序无关的 JSON 序列化。 */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
