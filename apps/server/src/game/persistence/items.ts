import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { actorItems, actors, droppedItems, stageItems, stages, worlds } from "../../db/schema";
import { normalizeEntityName } from "../entity-identity/normalize";
import { recordItemIdentity } from "../entity-identity/registry";
import { GameError } from "../errors";
import { type ItemKind, isEquipmentKind, isStackableKind } from "../kernel/item-kinds";
import type { Item } from "../kernel/item-state";
import { allocateEntitySeq } from "./entity-seq";
import { type ItemClassRef, sameItemClass } from "./item-identity";
import { itemColumnValues } from "./item-values";
import type { DroppedItemRow, Executor, ItemRow, StageItemRow } from "./rows";

/**
 * 三张道具表（角色随身道具 / 尸体掉落道具 / 舞台容器）之间的读写与搬运；
 * 接受 `Executor`，事务里传 `tx` 即可。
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

async function loadActorItemWhere(
  executor: Executor,
  actorId: string,
  condition: SQL,
): Promise<ItemRow | undefined> {
  const [item] = await executor
    .select()
    .from(actorItems)
    .where(and(eq(actorItems.actorId, actorId), condition))
    .orderBy(asc(actorItems.seq))
    .limit(1);
  return item;
}

/** 按稳定 id 读某个 actor 名下的一件道具。 */
export async function loadActorItemById(
  executor: Executor,
  actorId: string,
  itemId: string,
): Promise<ItemRow | undefined> {
  return loadActorItemWhere(executor, actorId, eq(actorItems.id, itemId));
}

/** 按内容 key 读某个 actor 名下的道具；同 key 有多行时取 `seq` 最小的一行。 */
export async function loadActorItemByKey(
  executor: Executor,
  actorId: string,
  key: string,
): Promise<ItemRow | undefined> {
  return loadActorItemWhere(executor, actorId, eq(actorItems.key, key));
}

/** 按道具实体序号读某个 actor 名下的一件道具。 */
export async function loadActorItemBySeq(
  executor: Executor,
  actorId: string,
  seq: number,
): Promise<ItemRow | undefined> {
  return loadActorItemWhere(executor, actorId, eq(actorItems.seq, seq));
}

async function loadStageItemWhere(
  executor: Executor,
  stageId: string,
  zoneKey: string,
  condition: SQL,
): Promise<StageItemRow | undefined> {
  const [item] = await executor
    .select()
    .from(stageItems)
    .where(and(eq(stageItems.stageId, stageId), eq(stageItems.zoneKey, zoneKey), condition))
    .orderBy(asc(stageItems.seq))
    .limit(1);
  return item;
}

/** 按稳定 id 读区域上的一件舞台道具。 */
export async function loadStageItemById(
  executor: Executor,
  stageId: string,
  zoneKey: string,
  itemId: string,
): Promise<StageItemRow | undefined> {
  return loadStageItemWhere(executor, stageId, zoneKey, eq(stageItems.id, itemId));
}

/** 按内容 key 读区域上的一件舞台道具。 */
export async function loadStageItemByKey(
  executor: Executor,
  stageId: string,
  zoneKey: string,
  key: string,
): Promise<StageItemRow | undefined> {
  return loadStageItemWhere(executor, stageId, zoneKey, eq(stageItems.key, key));
}

/** 按道具实体序号读区域上的一件舞台道具。 */
export async function loadStageItemBySeq(
  executor: Executor,
  stageId: string,
  zoneKey: string,
  seq: number,
): Promise<StageItemRow | undefined> {
  return loadStageItemWhere(executor, stageId, zoneKey, eq(stageItems.seq, seq));
}

/** 按道具实体序号读当前舞台上的一件道具（区域或通路不限）。 */
export async function loadStageItemOnStageBySeq(
  executor: Executor,
  stageId: string,
  seq: number,
): Promise<StageItemRow | undefined> {
  const [item] = await executor
    .select()
    .from(stageItems)
    .where(and(eq(stageItems.stageId, stageId), eq(stageItems.seq, seq)))
    .orderBy(asc(stageItems.seq))
    .limit(1);
  return item;
}

/** 按道具实体序号读当前舞台上的一件 scenery 布景道具（区域或通路均可）。 */
export async function loadStageSceneryBySeq(
  executor: Executor,
  stageId: string,
  seq: number,
): Promise<StageItemRow | undefined> {
  const [item] = await executor
    .select()
    .from(stageItems)
    .where(and(eq(stageItems.stageId, stageId), eq(stageItems.seq, seq)))
    .limit(1);
  return item?.kind === "scenery" ? item : undefined;
}

/** 可并入计数的已有行：只在可堆叠大类里找同类行。 */
async function findMergeableActorItem(
  executor: Executor,
  actorId: string,
  identity: ItemClassRef,
  excludeId?: string,
): Promise<ItemRow | undefined> {
  if (!isStackableKind(identity.kind)) {
    return undefined;
  }
  const rows = await executor
    .select()
    .from(actorItems)
    .where(eq(actorItems.actorId, actorId))
    .orderBy(asc(actorItems.seq));
  return rows.find(
    (row) => row.id !== excludeId && isStackableKind(row.kind) && sameItemClass(row, identity),
  );
}

/** 与 `findMergeableActorItem` 同口径，作用域是尸体的掉落道具。 */
async function findMergeableDroppedItem(
  executor: Executor,
  actorId: string,
  identity: ItemClassRef,
  excludeId?: string,
): Promise<DroppedItemRow | undefined> {
  if (!isStackableKind(identity.kind)) {
    return undefined;
  }
  const rows = await executor
    .select()
    .from(droppedItems)
    .where(eq(droppedItems.actorId, actorId))
    .orderBy(asc(droppedItems.seq));
  return rows.find(
    (row) => row.id !== excludeId && isStackableKind(row.kind) && sameItemClass(row, identity),
  );
}

/** 合并两行同类可堆叠道具：组件按顺序拼接，总件数由调用方累加。 */
function mergedComponents(existing: readonly Item[], incoming: readonly Item[]): Item[] {
  return [...existing, ...incoming];
}

type CopyableItem = Omit<ItemRow, "id" | "actorId" | "createdAt">;

/** 换作用域不换实体：保留 seq 与字段，只生成新的行 id。 */
function copyItemValues(item: CopyableItem, actorId: string) {
  return {
    id: randomUUID(),
    seq: item.seq,
    actorId,
    ...itemColumnValues(item),
  };
}

/**
 * 舞台道具转入 actor 随身道具：同类可堆叠并入已有行，其余新建一行。
 */
export async function moveStageItemToActor(
  executor: Executor,
  stageItem: StageItemRow,
  actorId: string,
): Promise<void> {
  if (stageItem.kind === "scenery") {
    throw new GameError("invalid_action", "布景不能转移或拾取");
  }
  const existing = await findMergeableActorItem(executor, actorId, stageItem);
  await executor.delete(stageItems).where(eq(stageItems.id, stageItem.id));
  if (existing) {
    await executor
      .update(actorItems)
      .set({
        count: existing.count + stageItem.count,
        components: mergedComponents(existing.components, stageItem.components),
      })
      .where(eq(actorItems.id, existing.id));
    return;
  }
  await executor.insert(actorItems).values(copyItemValues(stageItem, actorId));
}

/**
 * 道具在 actor 之间转移（give / steal）：同类可堆叠并入已有行，其余改归属。
 */
export async function transferItemToActor(
  executor: Executor,
  item: ItemRow,
  actorId: string,
): Promise<void> {
  const existing = await findMergeableActorItem(executor, actorId, item, item.id);
  if (!existing) {
    await executor.update(actorItems).set({ actorId }).where(eq(actorItems.id, item.id));
    return;
  }
  await executor
    .update(actorItems)
    .set({
      count: existing.count + item.count,
      components: mergedComponents(existing.components, item.components),
    })
    .where(eq(actorItems.id, existing.id));
  await executor.delete(actorItems).where(eq(actorItems.id, item.id));
}

/** 道具转给死亡角色（give）：写进对方的掉落道具，同类可堆叠并入已有行，其余改写归属。 */
export async function transferItemToDroppedItem(
  executor: Executor,
  item: ItemRow,
  actorId: string,
): Promise<void> {
  const existing = await findMergeableDroppedItem(executor, actorId, item, item.id);
  await executor.delete(actorItems).where(eq(actorItems.id, item.id));
  if (existing) {
    await executor
      .update(droppedItems)
      .set({
        count: existing.count + item.count,
        components: mergedComponents(existing.components, item.components),
      })
      .where(eq(droppedItems.id, existing.id));
    return;
  }
  await executor.insert(droppedItems).values(copyItemValues(item, actorId));
}

/** 掉落道具转入 actor 随身道具（loot）；同类可堆叠合并计数并拼接组件，保留已有行字段与来源。 */
export async function moveDroppedItemToActor(
  executor: Executor,
  item: DroppedItemRow,
  actorId: string,
): Promise<void> {
  const existing = await findMergeableActorItem(executor, actorId, item, item.id);
  await executor.delete(droppedItems).where(eq(droppedItems.id, item.id));
  if (existing) {
    await executor
      .update(actorItems)
      .set({
        count: existing.count + item.count,
        components: mergedComponents(existing.components, item.components),
      })
      .where(eq(actorItems.id, existing.id));
    return;
  }
  await executor.insert(actorItems).values(copyItemValues(item, actorId));
}

/** 死亡宣布时把非装备类道具转入掉落道具；装备类留在随身道具里。 */
export async function moveNonEquipmentItemsToDroppedItems(
  executor: Executor,
  actorId: string,
): Promise<void> {
  const rows = await executor
    .select()
    .from(actorItems)
    .where(eq(actorItems.actorId, actorId))
    .orderBy(asc(actorItems.seq));
  for (const item of rows) {
    if (isEquipmentKind(item.kind)) {
      continue;
    }
    const existing = await findMergeableDroppedItem(executor, actorId, item);
    await executor.delete(actorItems).where(eq(actorItems.id, item.id));
    if (existing) {
      await executor
        .update(droppedItems)
        .set({
          count: existing.count + item.count,
          components: mergedComponents(existing.components, item.components),
        })
        .where(eq(droppedItems.id, existing.id));
      continue;
    }
    await executor.insert(droppedItems).values(copyItemValues(item, actorId));
  }
}

/** 复活对账：把掉落道具全部并回随身道具，并清空掉落道具。 */
export async function restoreDroppedItemsToActor(
  executor: Executor,
  actorId: string,
): Promise<void> {
  const rows = await executor
    .select()
    .from(droppedItems)
    .where(eq(droppedItems.actorId, actorId))
    .orderBy(asc(droppedItems.seq));
  for (const item of rows) {
    await moveDroppedItemToActor(executor, item, actorId);
  }
}

export type ItemDraft = {
  key: string;
  name: string;
  look: string;
  description?: string;
  kind: ItemKind;
  count: number;
};

type ExistingItemRow = {
  key: string | null;
  name: string;
  kind: ItemKind;
};

/** 道具行与其嵌套组成项都算同一局的道具定义。 */
function collectItemDefinitions(
  rows: readonly {
    key: string | null;
    name: string;
    kind: ItemKind;
    components?: readonly Item[];
  }[],
): ExistingItemRow[] {
  const definitions: ExistingItemRow[] = [];
  const visit = (item: {
    key: string | null;
    name: string;
    kind: ItemKind;
    components?: readonly Item[];
  }): void => {
    definitions.push({ key: item.key, name: item.name, kind: item.kind });
    for (const child of item.components ?? []) {
      visit(child);
    }
  };
  for (const row of rows) {
    visit(row);
  }
  return definitions;
}

async function listGameItemDefinitions(
  executor: Executor,
  gameId: string,
): Promise<ExistingItemRow[]> {
  const [world] = await executor
    .select({ id: worlds.id })
    .from(worlds)
    .where(eq(worlds.gameId, gameId))
    .limit(1);
  if (!world) {
    throw new GameError("invalid_state", `游戏缺少 world: ${gameId}`);
  }
  const stageRows = await executor
    .select({ id: stages.id })
    .from(stages)
    .where(eq(stages.worldId, world.id));
  const stageIds = stageRows.map((stage) => stage.id);
  const actorRows =
    stageIds.length === 0
      ? []
      : await executor
          .select({ id: actors.id })
          .from(actors)
          .where(inArray(actors.stageId, stageIds));
  const actorIds = actorRows.map((actor) => actor.id);
  const [actorItemRows, droppedItemRows] =
    actorIds.length === 0
      ? [[], []]
      : await Promise.all([
          executor
            .select({
              key: actorItems.key,
              name: actorItems.name,
              kind: actorItems.kind,
              components: actorItems.components,
            })
            .from(actorItems)
            .where(inArray(actorItems.actorId, actorIds)),
          executor
            .select({
              key: droppedItems.key,
              name: droppedItems.name,
              kind: droppedItems.kind,
              components: droppedItems.components,
            })
            .from(droppedItems)
            .where(inArray(droppedItems.actorId, actorIds)),
        ]);
  const stageItemRows =
    stageIds.length === 0
      ? []
      : await executor
          .select({
            key: stageItems.key,
            name: stageItems.name,
            kind: stageItems.kind,
            components: stageItems.components,
          })
          .from(stageItems)
          .where(inArray(stageItems.stageId, stageIds));
  return collectItemDefinitions([...actorItemRows, ...droppedItemRows, ...stageItemRows]);
}

/** 新写入的 key 与名字不能占用另一个已有道具定义；同 key 同名是同一份定义。 */
function assertItemDefinitionAvailable(
  definitions: readonly ExistingItemRow[],
  draft: ItemDraft,
  key: string,
): void {
  const name = normalizeEntityName(draft.name);
  for (const definition of definitions) {
    if (definition.key !== null && definition.key.trim() === key) {
      if (normalizeEntityName(definition.name) !== name) {
        throw new GameError(
          "invalid_action",
          `道具 key 与已有定义冲突: ${key}（${definition.name}）`,
        );
      }
      if (definition.kind !== draft.kind) {
        throw new GameError(
          "invalid_action",
          `道具大类与已有定义冲突: ${draft.name}（${definition.kind} / ${draft.kind}）`,
        );
      }
      continue;
    }
    if (normalizeEntityName(definition.name) === name) {
      throw new GameError("invalid_action", `道具名与已有定义冲突: ${draft.name}`);
    }
  }
}

/**
 * 把死亡掉落的材料写进尸体掉落道具，返回实际写入或堆叠的名字；
 * 运行时 key 与名字不得占用另一个已有道具定义。
 */
export async function writeDroppedItems(
  executor: Executor,
  gameId: string,
  actorId: string,
  drafts: readonly ItemDraft[],
): Promise<string[]> {
  if (drafts.length === 0) {
    return [];
  }
  const written: string[] = [];
  const definitions = await listGameItemDefinitions(executor, gameId);
  for (const draft of drafts) {
    const key = draft.key.trim();
    if (key.length === 0) {
      throw new GameError("invalid_action", `道具 key 不能为空: ${draft.name}`);
    }
    assertItemDefinitionAvailable(definitions, draft, key);
    if (draft.count > 1 && !isStackableKind(draft.kind)) {
      throw new GameError("invalid_action", `不可堆叠的道具 count 只能为 1: ${draft.kind}`);
    }
    const existing = await findMergeableDroppedItem(executor, actorId, { ...draft, key });
    if (existing) {
      await executor
        .update(droppedItems)
        .set({ count: existing.count + draft.count })
        .where(eq(droppedItems.id, existing.id));
      written.push(existing.name);
      continue;
    }
    const itemId = randomUUID();
    await executor.insert(droppedItems).values({
      id: itemId,
      seq: await allocateEntitySeq(executor, gameId),
      actorId,
      ...itemColumnValues({
        key,
        name: draft.name,
        look: draft.look,
        ...(draft.description === undefined ? {} : { description: draft.description }),
        kind: draft.kind,
        components: [],
        count: draft.count,
      }),
    });
    definitions.push({ key, name: draft.name, kind: draft.kind });
    await recordItemIdentity(executor, { gameId, key, name: draft.name, entityId: itemId });
    written.push(draft.name);
  }
  return written;
}
