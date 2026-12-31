import { describeItemBrief, describeItemIndexObserved } from "../item-state/describe";
import { ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemState } from "../kernel/item-state";

/** 挂载道具的披露层级：`index` 只留名字类与指认，`detail` 带完整描述与读数。 */
export type AttachedItemLevel = "index" | "detail";

/** 布景不参与拾取，展示与动作目标按此区分。 */
export function isSceneryItem(item: Pick<ItemState, "kind">): boolean {
  return item.kind === "scenery";
}

/** 容器内的可拾取道具。 */
export function nonSceneryItems<T extends Pick<ItemState, "kind">>(items: readonly T[]): T[] {
  return items.filter((item) => !isSceneryItem(item));
}

/** 容器内全部 scenery，供 use / fit 目标枚举。 */
export function sceneryItems<T extends Pick<ItemState, "kind">>(items: readonly T[]): T[] {
  return items.filter(isSceneryItem);
}

/** 细节行：布景单列，其余按普通道具列出，带完整描述与读数。 */
export function describeAttachedItems(items: readonly ItemState[]): string[] {
  return items.map((item) =>
    isSceneryItem(item)
      ? `  布景：${describeAttachedItem(item)}`
      : `  - ${describeAttachedItem(item)}`,
  );
}

/** 索引行：只留名字类与指认（道具序号）。 */
export function describeAttachedItemsIndex(items: readonly ItemState[]): string[] {
  return items.map((item) =>
    isSceneryItem(item)
      ? `  布景：${describeItemIndexObserved(item)}`
      : `  - ${describeItemIndexObserved(item)}`,
  );
}

function describeAttachedItem(item: ItemState): string {
  return `${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}）：${describeItemBrief(item)}`;
}
