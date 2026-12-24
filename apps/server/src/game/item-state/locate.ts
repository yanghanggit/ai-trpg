import { locateUnique } from "../kernel/identity-locate";

/**
 * 道具集合内的状态层定位。
 *
 * 道具只存在于某个作用域（actor 背包或舞台锚点），名字也只在作用域内唯一；
 * 调用方传入对应集合，四个入口按 `id` / `key` / `seq` / `name` 并存。
 * 同名道具允许出现在不同作用域，跨作用域定位不要直接合并集合。
 */
type ItemIdentity = {
  id: string;
  seq: number;
  key?: string | null;
  name: string;
};

/** 按道具 id 定位。 */
export function findItemById<T extends ItemIdentity>(items: readonly T[], id: string): T {
  return locateUnique(items, (item) => item.id === id, {
    missing: `道具不存在: ${id}`,
    ambiguous: `道具 id 不唯一: ${id}`,
  });
}

/** 按内容 key 定位。 */
export function findItemByKey<T extends ItemIdentity>(items: readonly T[], key: string): T {
  return locateUnique(items, (item) => item.key === key, {
    missing: `道具不存在: ${key}`,
    ambiguous: `道具 key 不唯一: ${key}`,
  });
}

/** 按道具实体序号定位。 */
export function findItemBySeq<T extends ItemIdentity>(items: readonly T[], seq: number): T {
  return locateUnique(items, (item) => item.seq === seq, {
    missing: `道具不存在: ${seq}`,
    ambiguous: `道具序号不唯一: ${seq}`,
  });
}

/** 按作用域内的道具名定位。 */
export function findItemByName<T extends ItemIdentity>(items: readonly T[], name: string): T {
  return locateUnique(items, (item) => item.name === name, {
    missing: `道具不存在: ${name}`,
    ambiguous: `道具名称不唯一: ${name}`,
  });
}
