import { randomUUID } from "node:crypto";
import { toStats } from "@ai-trpg/engine/stats";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { actors, items, stageItems, stages, worlds } from "../../db/schema";
import { GameError } from "../errors";
import { normalizeAffixTriggers } from "../kernel/affixes";
import { type ItemKind, isStackableKind } from "../kernel/types";
import { normalizeEntityName } from "../name-integrity/normalize";
import { allocateEntitySeq } from "./entity-seq";
import { type ItemIdentity, sameItem } from "./item-identity";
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

async function findActorItemBySameIdentity(
  executor: Executor,
  actorId: string,
  identity: ItemIdentity,
  excludeId?: string,
): Promise<ItemRow | undefined> {
  const rows = await executor
    .select()
    .from(items)
    .where(eq(items.actorId, actorId))
    .orderBy(asc(items.seq));
  return rows.find((row) => row.id !== excludeId && sameItem(row, identity));
}

/** 不可堆叠大类不允许合并进同 key 的已有行。 */
function assertStackableMerge(
  existing: { kind: ItemKind; name: string },
  incoming: { kind: ItemKind },
): void {
  if (!isStackableKind(existing.kind) || !isStackableKind(incoming.kind)) {
    throw new GameError("invalid_action", `不可堆叠的道具不能合并: ${existing.name}`);
  }
}

/**
 * 舞台道具转入 actor 背包：可堆叠的同 `key` 并入已有行的 `count`，其余新建一行。
 */
export async function moveStageItemToActor(
  executor: Executor,
  stageItem: StageItemRow,
  actorId: string,
): Promise<void> {
  const existing = await findActorItemBySameIdentity(executor, actorId, stageItem);
  if (existing) {
    assertStackableMerge(existing, stageItem);
  }
  await executor.delete(stageItems).where(eq(stageItems.id, stageItem.id));
  if (existing) {
    await executor
      .update(items)
      .set({ count: existing.count + stageItem.count })
      .where(eq(items.id, existing.id));
    return;
  }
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
 * 道具在 actor 之间转移：可堆叠的同 `key` 并入已有行的 `count`，其余保留整行并改归属。
 */
export async function transferItemToActor(
  executor: Executor,
  item: ItemRow,
  actorId: string,
): Promise<void> {
  const existing = await findActorItemBySameIdentity(executor, actorId, item, item.id);
  if (!existing) {
    await executor.update(items).set({ actorId }).where(eq(items.id, item.id));
    return;
  }
  assertStackableMerge(existing, item);
  await executor
    .update(items)
    .set({ count: existing.count + item.count })
    .where(eq(items.id, existing.id));
  await executor.delete(items).where(eq(items.id, item.id));
}

export type ItemDraft = {
  key: string;
  name: string;
  description: string;
  kind: ItemKind;
  count: number;
};

type ItemDefinition = {
  key: string | null;
  name: string;
  kind: ItemKind;
};

async function listGameItemDefinitions(
  executor: Executor,
  gameId: string,
): Promise<ItemDefinition[]> {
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
  const itemRows =
    actorIds.length === 0
      ? []
      : await executor
          .select({ key: items.key, name: items.name, kind: items.kind })
          .from(items)
          .where(inArray(items.actorId, actorIds));
  const stageItemRows =
    stageIds.length === 0
      ? []
      : await executor
          .select({ key: stageItems.key, name: stageItems.name, kind: stageItems.kind })
          .from(stageItems)
          .where(inArray(stageItems.stageId, stageIds));
  return [...itemRows, ...stageItemRows];
}

/** 新写入的 key 与名字不能占用另一个已有道具定义；同 key 同名是同一份定义，可堆叠。 */
function assertItemDefinitionAvailable(
  definitions: readonly ItemDefinition[],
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
 * 把道具草稿写进 actor 背包，返回实际写入/堆叠的名字。
 *
 * 同 key 可堆叠大类并入已有行，保留已有行的字段与来源；新定义写当前来源。
 * 运行时生成的 key 与名字不得占用另一个已有道具定义；掉在尸体上而不是地上：
 * 搜刮走 `steal`，`pickup` 只够得到舞台道具。
 */
export async function writeItemsToActor(
  executor: Executor,
  gameId: string,
  actorId: string,
  source: string,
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
    const existing = await findActorItemBySameIdentity(executor, actorId, { key });
    if (existing) {
      assertStackableMerge(existing, draft);
      await executor
        .update(items)
        .set({ count: existing.count + draft.count })
        .where(eq(items.id, existing.id));
      written.push(existing.name);
      continue;
    }
    await executor.insert(items).values({
      id: randomUUID(),
      seq: await allocateEntitySeq(executor, gameId),
      actorId,
      key,
      name: draft.name,
      description: draft.description,
      kind: draft.kind,
      source: draft.kind === "material" ? source : null,
      count: draft.count,
      stats: toStats({}),
      affixes: {},
      actions: [],
    });
    definitions.push({ key, name: draft.name, kind: draft.kind });
    written.push(draft.name);
  }
  return written;
}
