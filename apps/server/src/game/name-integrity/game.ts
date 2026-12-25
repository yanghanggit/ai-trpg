import { asc, eq, inArray } from "drizzle-orm";
import { actorItems, actors, dropBagItems, stageItems, stages, worlds } from "../../db/schema";
import { GameError } from "../errors";
import type { AffixTriggers } from "../kernel/types";
import type { Executor } from "../persistence/rows";
import { affixDefinitionKey } from "./affix-key";
import { normalizeEntityName } from "./normalize";
import type { NameEntry } from "./types";

/** 从数据库收集一局的全部待判重名字；路径用实体 id。 */
export async function collectGameNameEntries(
  executor: Pick<Executor, "select">,
  gameId: string,
): Promise<NameEntry[]> {
  const [world] = await executor.select().from(worlds).where(eq(worlds.gameId, gameId)).limit(1);
  if (!world) {
    throw new GameError("invalid_state", `游戏缺少 world: ${gameId}`);
  }

  const stageRows = await executor
    .select()
    .from(stages)
    .where(eq(stages.worldId, world.id))
    .orderBy(asc(stages.ordinal), asc(stages.seq));
  const stageIds = stageRows.map((stage) => stage.id);
  const actorRows =
    stageIds.length === 0
      ? []
      : await executor
          .select()
          .from(actors)
          .where(inArray(actors.stageId, stageIds))
          .orderBy(asc(actors.seq));
  const actorIds = actorRows.map((actor) => actor.id);
  const itemRows =
    actorIds.length === 0
      ? []
      : await executor
          .select()
          .from(actorItems)
          .where(inArray(actorItems.actorId, actorIds))
          .orderBy(asc(actorItems.seq));
  const dropBagItemRows =
    actorIds.length === 0
      ? []
      : await executor
          .select()
          .from(dropBagItems)
          .where(inArray(dropBagItems.actorId, actorIds))
          .orderBy(asc(dropBagItems.seq));
  const stageItemRows =
    stageIds.length === 0
      ? []
      : await executor
          .select()
          .from(stageItems)
          .where(inArray(stageItems.stageId, stageIds))
          .orderBy(asc(stageItems.seq));

  const entries: NameEntry[] = [
    entry({
      kind: "world",
      name: world.name,
      scope: "global",
      definitionKey: `world:${world.id}`,
      path: ["worlds", world.id, "name"],
      entityId: world.id,
    }),
  ];

  for (const stage of stageRows) {
    entries.push(
      entry({
        kind: "stage",
        name: stage.name,
        scope: "global",
        definitionKey: `stage:${stage.id}`,
        path: ["stages", stage.id, "name"],
        entityId: stage.id,
      }),
    );
  }

  for (const actor of actorRows) {
    entries.push(
      entry({
        kind: "actor",
        name: actor.name,
        scope: "global",
        definitionKey: `actor:${actor.id}`,
        path: ["actors", actor.id, "name"],
        entityId: actor.id,
      }),
    );
    actor.statusEffects.forEach((effect, index) => {
      entries.push(
        entry({
          kind: "statusEffect",
          name: effect.name,
          scope: "global",
          definitionKey: `status:${effect.key}`,
          path: ["actors", actor.id, "statusEffects", index, "name"],
        }),
      );
    });
  }

  for (const item of itemRows) {
    collectItem(entries, item, {
      scope: `item:actor:${item.actorId}`,
      path: ["actor_items", item.id],
    });
  }
  for (const item of dropBagItemRows) {
    collectItem(entries, item, {
      scope: `item:drop-bag:${item.actorId}`,
      path: ["drop_bag_items", item.id],
    });
  }
  for (const item of stageItemRows) {
    collectItem(entries, item, {
      scope: `item:stage:${item.stageId}:anchor:${item.anchorKey}`,
      path: ["stage_items", item.id],
    });
  }

  return entries;
}

/** 在一局的道具名里找规范化后相同的名字；调用方负责与道具创建串行。 */
export async function findItemNameConflict(
  executor: Pick<Executor, "select">,
  gameId: string,
  name: string,
): Promise<NameEntry | undefined> {
  const normalizedName = normalizeEntityName(name);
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
          .select({
            id: actorItems.id,
            key: actorItems.key,
            name: actorItems.name,
            actorId: actorItems.actorId,
          })
          .from(actorItems)
          .where(inArray(actorItems.actorId, actorIds));
  for (const item of itemRows) {
    if (normalizeEntityName(item.name) === normalizedName) {
      return entry({
        kind: "item",
        name: item.name,
        scope: `item:actor:${item.actorId}`,
        definitionKey: `item:${item.key ?? item.id}`,
        path: ["actor_items", item.id, "name"],
        entityId: item.id,
      });
    }
  }

  const dropBagRows =
    actorIds.length === 0
      ? []
      : await executor
          .select({
            id: dropBagItems.id,
            key: dropBagItems.key,
            name: dropBagItems.name,
            actorId: dropBagItems.actorId,
          })
          .from(dropBagItems)
          .where(inArray(dropBagItems.actorId, actorIds));
  for (const item of dropBagRows) {
    if (normalizeEntityName(item.name) === normalizedName) {
      return entry({
        kind: "item",
        name: item.name,
        scope: `item:drop-bag:${item.actorId}`,
        definitionKey: `item:${item.key ?? item.id}`,
        path: ["drop_bag_items", item.id, "name"],
        entityId: item.id,
      });
    }
  }

  const stageItemRows =
    stageIds.length === 0
      ? []
      : await executor
          .select({
            id: stageItems.id,
            key: stageItems.key,
            name: stageItems.name,
            stageId: stageItems.stageId,
            anchorKey: stageItems.anchorKey,
          })
          .from(stageItems)
          .where(inArray(stageItems.stageId, stageIds));
  for (const item of stageItemRows) {
    if (normalizeEntityName(item.name) === normalizedName) {
      return entry({
        kind: "item",
        name: item.name,
        scope: `item:stage:${item.stageId}:anchor:${item.anchorKey}`,
        definitionKey: `item:${item.key ?? item.id}`,
        path: ["stage_items", item.id, "name"],
        entityId: item.id,
      });
    }
  }
  return undefined;
}

function collectItem(
  entries: NameEntry[],
  item: {
    id: string;
    key: string | null;
    name: string;
    affixes: AffixTriggers;
  },
  input: { scope: string; path: (string | number)[] },
): void {
  entries.push(
    entry({
      kind: "item",
      name: item.name,
      scope: input.scope,
      definitionKey: `item:${item.key ?? item.id}`,
      path: [...input.path, "name"],
      entityId: item.id,
    }),
  );
  collectAffixes(entries, item.affixes, [...input.path, "affixes"]);
}

function collectAffixes(
  entries: NameEntry[],
  affixes: AffixTriggers,
  path: (string | number)[],
): void {
  for (const [trigger, list] of Object.entries(affixes ?? {})) {
    (list ?? []).forEach((affix, index) => {
      entries.push(
        entry({
          kind: "affix",
          name: affix.name,
          scope: "global",
          definitionKey: affixDefinitionKey(affix),
          path: [...path, trigger, index, "name"],
        }),
      );
    });
  }
}

function entry(input: Omit<NameEntry, "normalizedName">): NameEntry {
  return { ...input, normalizedName: normalizeEntityName(input.name) };
}
