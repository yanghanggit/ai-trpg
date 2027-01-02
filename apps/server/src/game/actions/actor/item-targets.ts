import { describeItemChoices } from "../../item-state/choice";
import { type ItemSeq, parseItemSeq } from "../../kernel/addressing/refs";
import type { ItemChoice } from "../../kernel/item-state";

/** 有候选道具时枚举序号，并把名字与序号配对写进描述。 */
export function itemSeqSchema(items: readonly ItemChoice[], description: string) {
  const choices = items.length === 0 ? "" : `；可选：${describeItemChoices(items)}`;
  return {
    type: "integer",
    description: `${description}${choices}`,
    ...(items.length > 0 ? { enum: items.map((item) => item.seq) } : {}),
  };
}

/** 道具序号数组参数；有候选时枚举序号并配对展示名。 */
export function itemSeqListSchema(
  items: readonly ItemChoice[],
  description: string,
  options: { minItems?: number; maxItems?: number } = {},
) {
  const choices = items.length === 0 ? "" : `；可选：${describeItemChoices(items)}`;
  return {
    type: "array",
    items: {
      type: "integer",
      ...(items.length > 0 ? { enum: items.map((item) => item.seq) } : {}),
    },
    ...(options.minItems === undefined ? {} : { minItems: options.minItems }),
    ...(options.maxItems === undefined ? {} : { maxItems: options.maxItems }),
    description: `${description}${choices}`,
  };
}

/** 解析单个 `itemSeq` 参数。 */
export function parseItemSeqArg(args: Record<string, unknown>, label: string): ItemSeq {
  return parseItemSeq(args.itemSeq, `${label} 的 itemSeq`);
}
