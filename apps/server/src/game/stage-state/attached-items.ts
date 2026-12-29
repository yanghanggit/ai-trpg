import { describeItemText, itemSourceNote } from "../item-state/describe";
import { ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemState } from "../kernel/item-state";

/** 布景不参与拾取，展示与动作目标按此区分。 */
export function isSceneryItem(item: Pick<ItemState, "kind">): boolean {
  return item.kind === "scenery";
}

/** 容器内的可拾取道具；舞台当前只从区域拾取。 */
export function nonSceneryItems<T extends Pick<ItemState, "kind">>(items: readonly T[]): T[] {
  return items.filter((item) => !isSceneryItem(item));
}

/** 容器内全部 scenery，供 use / fit 目标枚举。 */
export function sceneryItems<T extends Pick<ItemState, "kind">>(items: readonly T[]): T[] {
  return items.filter(isSceneryItem);
}

/** 展示行：布景单列，其余按普通道具列出。 */
export function describeAttachedItems(items: readonly ItemState[]): string[] {
  return items.map((item) =>
    isSceneryItem(item)
      ? `  布景：${describeAttachedItem(item, false)}`
      : `  - ${describeAttachedItem(item, true)}`,
  );
}

function describeAttachedItem(item: ItemState, withSource: boolean): string {
  const source = withSource ? itemSourceNote(item) : "";
  return `${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}${source}）：${describeItemText(item)}`;
}
