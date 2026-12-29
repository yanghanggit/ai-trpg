import type { StageItemRow } from "../persistence/rows";

/** 记忆渲染用的挂载道具名称与大类。 */
export type AttachedItemName = { name: string; kind: string };

/** 按区域 / 通路分组，保持调用方给的行顺序（按 seq 读行）。 */
export function groupAttachedItemNames(items: readonly StageItemRow[]): {
  byZone: Map<string, AttachedItemName[]>;
  byGate: Map<string, AttachedItemName[]>;
} {
  const byZone = new Map<string, AttachedItemName[]>();
  const byGate = new Map<string, AttachedItemName[]>();
  for (const item of items) {
    if (item.zoneKey !== null) {
      const list = byZone.get(item.zoneKey) ?? [];
      list.push({ name: item.name, kind: item.kind });
      byZone.set(item.zoneKey, list);
    } else if (item.gateKey !== null) {
      const list = byGate.get(item.gateKey) ?? [];
      list.push({ name: item.name, kind: item.kind });
      byGate.set(item.gateKey, list);
    }
  }
  return { byZone, byGate };
}

/** 行内摘要：布景带前缀，避免与可拾取道具混淆。 */
export function attachedItemLabels(items: readonly AttachedItemName[]): string[] {
  return items.map((item) => (item.kind === "scenery" ? `布景：${item.name}` : item.name));
}

/** 开场快照的分行：布景单列，其余按道具列出。 */
export function attachedItemOpeningLines(items: readonly AttachedItemName[]): string[] {
  return items.map((item) =>
    item.kind === "scenery" ? `  布景：${item.name}` : `  - ${item.name}`,
  );
}
