import { randomUUID } from "node:crypto";
import { toStats } from "@ai-trpg/engine/stats";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { items, stageItems } from "../../db/schema";
import { GameError } from "../errors";
import { normalizeAffixTriggers } from "../kernel/affixes";
import { findGlobalNameConflict } from "../name-integrity";
import { allocateEntitySeq } from "./entity-seq";
import { isSameItem } from "./item-identity";
import type { Executor, ItemRow, StageItemRow } from "./rows";

/**
 * 道具与舞台道具的读写操作：玩法层只表达「谁拿到什么」，不关心两张表怎么搬。
 */

/** 读一个舞台当前陈列的道具，按实体序号稳定排序。 */
export async function listStageItems(
  executor: Pick<Database, "select">,
  stageId: string,
): Promise<StageItemRow[]> {
  return executor
    .select()
    .from(stageItems)
    .where(eq(stageItems.stageId, stageId))
    .orderBy(asc(stageItems.seq));
}

/** 移除锚点上的全部道具；返回被移除的行数。 */
export async function deleteStageItemsByAnchor(
  executor: Executor,
  stageId: string,
  anchorKey: string,
): Promise<number> {
  const removed = await executor
    .delete(stageItems)
    .where(and(eq(stageItems.stageId, stageId), eq(stageItems.anchorKey, anchorKey)))
    .returning({ id: stageItems.id });
  return removed.length;
}

async function loadActorItemWhere(
  executor: Executor,
  actorId: string,
  condition: SQL,
): Promise<ItemRow | undefined> {
  const [item] = await executor
    .select()
    .from(items)
    .where(and(eq(items.actorId, actorId), condition))
    .orderBy(asc(items.seq))
    .limit(1);
  return item;
}

/** 按稳定 id 读某个 actor 名下的一件道具。 */
export async function loadActorItemById(
  executor: Executor,
  actorId: string,
  itemId: string,
): Promise<ItemRow | undefined> {
  return loadActorItemWhere(executor, actorId, eq(items.id, itemId));
}

/** 按内容 key 读某个 actor 名下的一件道具。 */
export async function loadActorItemByKey(
  executor: Executor,
  actorId: string,
  key: string,
): Promise<ItemRow | undefined> {
  return loadActorItemWhere(executor, actorId, eq(items.key, key));
}

/** 按道具实体序号读某个 actor 名下的一件道具。 */
export async function loadActorItemBySeq(
  executor: Executor,
  actorId: string,
  seq: number,
): Promise<ItemRow | undefined> {
  return loadActorItemWhere(executor, actorId, eq(items.seq, seq));
}

/** 按名字读某个 actor 的一件道具；名字在一个作用域里唯一。 */
export async function loadActorItemByName(
  executor: Executor,
  actorId: string,
  name: string,
): Promise<ItemRow | undefined> {
  return loadActorItemWhere(executor, actorId, eq(items.name, name));
}

async function loadStageItemWhere(
  executor: Executor,
  stageId: string,
  anchorKey: string,
  condition: SQL,
): Promise<StageItemRow | undefined> {
  const [item] = await executor
    .select()
    .from(stageItems)
    .where(and(eq(stageItems.stageId, stageId), eq(stageItems.anchorKey, anchorKey), condition))
    .orderBy(asc(stageItems.seq))
    .limit(1);
  return item;
}

/** 按稳定 id 读锚点上的一件舞台道具。 */
export async function loadStageItemById(
  executor: Executor,
  stageId: string,
  anchorKey: string,
  itemId: string,
): Promise<StageItemRow | undefined> {
  return loadStageItemWhere(executor, stageId, anchorKey, eq(stageItems.id, itemId));
}

/** 按内容 key 读锚点上的一件舞台道具。 */
export async function loadStageItemByKey(
  executor: Executor,
  stageId: string,
  anchorKey: string,
  key: string,
): Promise<StageItemRow | undefined> {
  return loadStageItemWhere(executor, stageId, anchorKey, eq(stageItems.key, key));
}

/** 按道具实体序号读锚点上的一件舞台道具。 */
export async function loadStageItemBySeq(
  executor: Executor,
  stageId: string,
  anchorKey: string,
  seq: number,
): Promise<StageItemRow | undefined> {
  return loadStageItemWhere(executor, stageId, anchorKey, eq(stageItems.seq, seq));
}

/** 按名字读锚点上的一件舞台道具；名字在同一锚点内唯一。 */
export async function loadStageItemByName(
  executor: Executor,
  stageId: string,
  anchorKey: string,
  name: string,
): Promise<StageItemRow | undefined> {
  return loadStageItemWhere(executor, stageId, anchorKey, eq(stageItems.name, name));
}

/**
 * 舞台道具转入 actor 背包。
 *
 * 背包里已有同名道具时：签名相同就并入 `count`（同一件东西的两份），
 * 签名不同说明是两件不同的东西，直接拒绝，避免覆盖或撞唯一索引。
 */
export async function moveStageItemToActor(
  executor: Executor,
  stageItem: StageItemRow,
  actorId: string,
): Promise<void> {
  const [existing] = await executor
    .select()
    .from(items)
    .where(and(eq(items.actorId, actorId), eq(items.name, stageItem.name)))
    .limit(1);
  if (existing) {
    if (!isSameItem(existing, stageItem)) {
      throw new GameError("invalid_action", `你已经有同名道具: ${stageItem.name}`);
    }
    await executor
      .update(items)
      .set({ count: existing.count + stageItem.count })
      .where(eq(items.id, existing.id));
    await executor.delete(stageItems).where(eq(stageItems.id, stageItem.id));
    return;
  }
  await executor.delete(stageItems).where(eq(stageItems.id, stageItem.id));
  await executor.insert(items).values({
    id: randomUUID(),
    // 换归属不是新建实体：保留原序号，避免拾取后道具在列表里跳到末尾。
    seq: stageItem.seq,
    actorId,
    key: stageItem.key,
    name: stageItem.name,
    description: stageItem.description,
    kind: stageItem.kind,
    source: stageItem.source,
    count: stageItem.count,
    stats: stageItem.stats,
    affixes: normalizeAffixTriggers(stageItem.affixes),
    actions: [...stageItem.actions],
    appearsInAppearance: stageItem.appearsInAppearance,
  });
}

/**
 * 道具在 actor 之间转移；`items.actor_id` 就是归属本身。
 *
 * 与拾取同一条规则：一个作用域里一个名字只有一行。背包里已有同名道具时，
 * 签名相同就并入 `count`（同一件东西的两份），签名不同说明是两件不同的东西，
 * 直接拒绝——否则后到的那件永远排不到名字地址，等于拿不到。
 */
export async function transferItemToActor(
  executor: Executor,
  item: ItemRow,
  actorId: string,
): Promise<void> {
  const [existing] = await executor
    .select()
    .from(items)
    .where(and(eq(items.actorId, actorId), eq(items.name, item.name)))
    .limit(1);
  if (!existing) {
    await executor.update(items).set({ actorId }).where(eq(items.id, item.id));
    return;
  }
  if (!isSameItem(existing, item)) {
    throw new GameError("invalid_action", `目标已经有同名的另一件道具: ${item.name}`);
  }
  await executor
    .update(items)
    .set({ count: existing.count + item.count })
    .where(eq(items.id, existing.id));
  await executor.delete(items).where(eq(items.id, item.id));
}

export type MaterialDrop = { name: string; description: string; count: number };

/**
 * 把掉落材料写进尸体背包。
 *
 * 掉在尸体上而不是地上：搜刮走 `steal`，`pickup` 只够得到舞台道具。
 * 同名材料并进已有那一行（材料可堆叠）；同名但不是材料说明尸体本来就有
 * 一件别的东西，跳过它，不去覆盖原有的道具。
 */
export async function addActorMaterials(
  executor: Executor,
  gameId: string,
  actorId: string,
  source: string,
  materials: readonly MaterialDrop[],
): Promise<{ written: string[]; skipped: string[] }> {
  const written: string[] = [];
  const skipped: string[] = [];
  if (materials.length === 0) {
    return { written, skipped };
  }

  const existingRows = await executor
    .select()
    .from(items)
    .where(
      and(
        eq(items.actorId, actorId),
        inArray(
          items.name,
          materials.map((material) => material.name),
        ),
      ),
    );
  const existingByName = new Map<string, ItemRow>();
  for (const row of [...existingRows].sort((a, b) => a.seq - b.seq)) {
    if (!existingByName.has(row.name)) {
      existingByName.set(row.name, row);
    }
  }

  for (const material of materials) {
    const existing = existingByName.get(material.name);
    if (existing?.kind === "material") {
      // 同一批材料按签名堆叠：名字相同但描述 / 来源不同的，视为不同道具。
      const candidate = {
        kind: "material" as const,
        name: material.name,
        description: material.description,
        stats: toStats({}),
        affixes: {},
        actions: [],
        source,
      };
      if (!isSameItem(existing, candidate)) {
        skipped.push(material.name);
        continue;
      }
      await executor
        .update(items)
        .set({ count: existing.count + material.count })
        .where(eq(items.id, existing.id));
      written.push(material.name);
      continue;
    }
    if (existing) {
      skipped.push(material.name);
      continue;
    }
    // 材料名不能遮蔽全局名；冲突时跳过。
    if (await findGlobalNameConflict(executor, gameId, material.name)) {
      skipped.push(material.name);
      continue;
    }
    await executor.insert(items).values({
      id: randomUUID(),
      seq: await allocateEntitySeq(executor, gameId),
      actorId,
      key: `material:${material.name}`,
      name: material.name,
      description: material.description,
      kind: "material",
      source,
      count: material.count,
      stats: toStats({}),
      affixes: {},
      actions: [],
    });
    written.push(material.name);
  }

  return { written, skipped };
}
