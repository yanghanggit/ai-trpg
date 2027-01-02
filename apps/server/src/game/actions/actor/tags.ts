import { GameError } from "../../errors";

/** 对话工具共用的自由标签参数。 */
export const actionTagsSchema = {
  type: "array",
  items: { type: "string" },
  description:
    "用几个自由短词概括这句台词的语气、意图或态度，不需要固定词表；没有合适标签就填空数组",
};

/** 归一化自由标签；显式空数组保留为空。 */
export function parseActionTags(raw: unknown, label: string): string[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw) || raw.some((value) => typeof value !== "string")) {
    throw new GameError("invalid_action", `${label} 的 tags 必须是字符串数组`);
  }
  const tags = raw.map((value) => value.trim()).filter((value) => value.length > 0);
  return [...new Set(tags)];
}
