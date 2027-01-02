import { asc, eq, inArray } from "drizzle-orm";
import { actorItems, actors, droppedItems, stageItems, stages, worlds } from "../../db/schema";
import { GameError } from "../errors";
import type { AffixesByTriggerKind } from "../kernel/affixes";
import type { Item } from "../kernel/item-state";
import type { Executor } from "../persistence/rows";
import { normalizeEntityName } from "./normalize";
import type { IdentityEntry } from "./types";

/** 从数据库收集一局的全部非道具定义身份；道具不参与。 */
export async function collectGameIdentityEntries(
  executor: Pick<Executor, "select">,
  gameId: string,
): Promise<IdentityEntry[]> {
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
  const droppedItemRows =
    actorIds.length === 0
      ? []
      : await executor
          .select()
          .from(droppedItems)
          .where(inArray(droppedItems.actorId, actorIds))
          .orderBy(asc(droppedItems.seq));
  const stageItemRows =
    stageIds.length === 0
      ? []
      : await executor
          .select()
          .from(stageItems)
          .where(inArray(stageItems.stageId, stageIds))
          .orderBy(asc(stageItems.seq));

  const entries: IdentityEntry[] = [
    entry({
      kind: "world",
      key: world.key,
      name: world.name,
      path: ["worlds", world.id, "name"],
      entityId: world.id,
    }),
  ];

  for (const stage of stageRows) {
    entries.push(
      entry({
        kind: "stage",
        key: stage.key ?? stage.id,
        name: stage.name,
        path: ["stages", stage.id, "name"],
        entityId: stage.id,
      }),
    );
    const stageKey = stage.key ?? stage.id;
    for (const zone of stage.zones ?? []) {
      entries.push(
        entry({
          kind: "zone",
          key: `${stageKey}/${zone.key}`,
          name: zone.name,
          scope: stageKey,
          path: ["stages", stage.id, "zones", zone.id, "name"],
          entityId: zone.id,
        }),
      );
    }
    for (const gate of stage.gates ?? []) {
      entries.push(
        entry({
          kind: "gate",
          key: `${stageKey}/${gate.key}`,
          name: gate.name,
          scope: stageKey,
          path: ["stages", stage.id, "gates", gate.id, "name"],
          entityId: gate.id,
        }),
      );
    }
  }

  for (const actor of actorRows) {
    entries.push(
      entry({
        kind: "actor",
        key: actor.key ?? actor.id,
        name: actor.name,
        path: ["actors", actor.id, "name"],
        entityId: actor.id,
      }),
    );
    actor.statusEffects.forEach((statusEffect, index) => {
      entries.push(
        entry({
          kind: "statusEffect",
          key: statusEffect.key,
          name: statusEffect.name,
          path: ["actors", actor.id, "statusEffects", index, "name"],
        }),
      );
    });
  }

  for (const item of itemRows) {
    collectItemAffixes(entries, item, ["actor_items", item.id]);
  }
  for (const item of droppedItemRows) {
    collectItemAffixes(entries, item, ["dropped_items", item.id]);
  }
  for (const item of stageItemRows) {
    collectItemAffixes(entries, item, ["stage_items", item.id]);
  }

  return entries;
}

function collectItemAffixes(
  entries: IdentityEntry[],
  item: { affixes?: AffixesByTriggerKind; components?: readonly Item[] },
  path: (string | number)[],
): void {
  collectAffixes(entries, item.affixes, [...path, "affixes"]);
  (item.components ?? []).forEach((child, index) => {
    collectItemAffixes(entries, child, [...path, "components", index]);
  });
}

function collectAffixes(
  entries: IdentityEntry[],
  affixes: AffixesByTriggerKind | undefined,
  path: (string | number)[],
): void {
  for (const [trigger, list] of Object.entries(affixes ?? {})) {
    (list ?? []).forEach((affix, index) => {
      entries.push(
        entry({
          kind: "affix",
          key: affix.key,
          name: affix.name,
          path: [...path, trigger, index, "name"],
        }),
      );
    });
  }
}

function entry(input: Omit<IdentityEntry, "normalizedName">): IdentityEntry {
  return { ...input, normalizedName: normalizeEntityName(input.name) };
}
