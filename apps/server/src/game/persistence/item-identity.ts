/**
 * 道具身份判定：两件道具是不是同一个。
 *
 * `key` 是道具定义身份；`id`、`seq`、`count`、归属、位置与 `components` 都不参与判定。
 */

/** 等价判定的输入形状。 */
export type ItemKeyRef = {
  key: string | null;
};

/** 比较口径：去掉首尾空白，不改大小写与其它字符。 */
export function itemKey(key: string | null): string | null {
  if (key === null) {
    return null;
  }
  const normalized = key.trim();
  return normalized.length > 0 ? normalized : null;
}

/** `key` 相同即同一个道具，可以合并累加 `count`。 */
export function sameItem(a: ItemKeyRef, b: ItemKeyRef): boolean {
  const aKey = itemKey(a.key);
  return aKey !== null && aKey === itemKey(b.key);
}
