/**
 * 道具的两层身份判定，互不推导：
 *
 * - 同一件道具按 `seq`（本局唯一的实例序号；`id`、归属与位置随搬运变化）。
 * - 同类按内容属性逐项相同；`components` 与 `id`、`seq`、`actorId`、`count`、`createdAt`
 *   属于组成或实例状态，不参与比对。
 */

import { type ItemValueInput, itemColumnValues } from "./item-values";

/** 实例比对的输入形状。 */
export type ItemInstanceRef = {
  seq: number;
};

/** 同类比对的输入形状：可取道具行或内容草稿。 */
export type ItemClassRef = ItemValueInput;

/** 定义 key 的比较口径：去掉首尾空白，不改大小写与其它字符。 */
export function itemKey(key: string | null): string | null {
  if (key === null) {
    return null;
  }
  const normalized = key.trim();
  return normalized.length > 0 ? normalized : null;
}

/** 同一件道具：只比 `seq`。 */
export function sameItem(a: ItemInstanceRef, b: ItemInstanceRef): boolean {
  return a.seq === b.seq;
}

/** 同类：除 `components` 与实例/行字段外，内容属性逐项相同。 */
export function sameItemClass(a: ItemClassRef, b: ItemClassRef): boolean {
  const left = itemColumnValues(a);
  const right = itemColumnValues(b);
  return (
    itemKey(left.key) === itemKey(right.key) &&
    left.name === right.name &&
    left.look === right.look &&
    left.description === right.description &&
    left.kind === right.kind &&
    left.maxTargets === right.maxTargets &&
    left.participatesInAppearance === right.participatesInAppearance &&
    deepEqual(left.stats, right.stats) &&
    deepEqual(left.affixes, right.affixes) &&
    deepEqual(left.actions, right.actions)
  );
}

/** 对象键顺序无关的深度比较；`undefined` 字段按缺省处理。 */
function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((value, index) => deepEqual(value, right[index]));
  }
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
    return false;
  }
  const leftEntries = Object.entries(left).filter(([, value]) => value !== undefined);
  const rightEntries = Object.entries(right).filter(([, value]) => value !== undefined);
  if (leftEntries.length !== rightEntries.length) {
    return false;
  }
  const rightMap = new Map(rightEntries);
  return leftEntries.every(
    ([key, value]) => rightMap.has(key) && deepEqual(value, rightMap.get(key)),
  );
}
