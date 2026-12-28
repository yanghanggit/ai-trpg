import { itemSeqOf } from "../kernel/addressing/refs";
import type { ItemChoice } from "../kernel/item-state";

/** 把状态或行里的道具投影成工具候选项：稳定序号配展示名。 */
export function itemChoiceOf(item: { seq: number; name: string }): ItemChoice {
  return { seq: itemSeqOf(item.seq), name: item.name };
}

/** 控制面候选文案：名字（道具序号 N）。 */
export function describeItemChoices(items: readonly ItemChoice[]): string {
  return items.map((item) => `${item.name}（道具序号 ${item.seq}）`).join("、");
}
