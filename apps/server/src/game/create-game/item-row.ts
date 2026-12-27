import { randomUUID } from "node:crypto";
import { itemColumnValues } from "../persistence/item-values";
import type { ItemDefinition } from "../world-definition/types";

/** 内容定义 → 道具行；分配新 id 与序号，其余列由公共归一给出。 */
export function itemValues(item: ItemDefinition, seq: number) {
  return {
    id: randomUUID(),
    seq,
    ...itemColumnValues(item),
  };
}
