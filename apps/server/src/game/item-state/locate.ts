import { locateUnique } from "../kernel/identity-locate";

/**
 * 道具集合内的状态层定位。
 *
 * 道具只存在于某个作用域（actor 随身道具或舞台区域）；调用方传入对应集合，
 * 三个入口按 `id` / `key` / `seq` 并存。名字不是地址，不提供按名定位。
 */
type LocatableItem = {
  id: string;
  seq: number;
  key?: string | null;
  name: string;
};

/** 按道具 id 定位。 */
export function findItemById<T extends LocatableItem>(items: readonly T[], id: string): T {
  return locateUnique(items, (item) => item.id === id, {
    missing: `道具不存在: ${id}`,
    ambiguous: `道具 id 不唯一: ${id}`,
  });
}

/** 按内容 key 定位。 */
export function findItemByKey<T extends LocatableItem>(items: readonly T[], key: string): T {
  return locateUnique(items, (item) => item.key === key, {
    missing: `道具不存在: ${key}`,
    ambiguous: `道具 key 不唯一: ${key}`,
  });
}

/** 按道具实体序号定位。 */
export function findItemBySeq<T extends LocatableItem>(items: readonly T[], seq: number): T {
  return locateUnique(items, (item) => item.seq === seq, {
    missing: `道具不存在: ${seq}`,
    ambiguous: `道具序号不唯一: ${seq}`,
  });
}
