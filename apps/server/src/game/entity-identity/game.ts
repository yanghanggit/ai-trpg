import { asc, eq, inArray } from "drizzle-orm";
import { actorItems, actors, dropBagItems, stageItems, stages, worlds } from "../../db/schema";
import { GameError } from "../errors";
import type { AffixesByTriggerKind } from "../kernel/affixes";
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
    actor.statusEffects.forEach((effect, index) => {
      entries.push(
        entry({
          kind: "statusEffect",
          key: effect.key,
          name: effect.name,
          path: ["actors", actor.id, "statusEffects", index, "name"],
        }),
      );
    });
  }

  for (const item of itemRows) {
    collectAffixes(entries, item.affixes, ["actor_items", item.id, "affixes"]);
  }
  for (const item of dropBagItemRows) {
    collectAffixes(entries, item.affixes, ["drop_bag_items", item.id, "affixes"]);
  }
  for (const item of stageItemRows) {
    collectAffixes(entries, item.affixes, ["stage_items", item.id, "affixes"]);
  }

  return entries;
}

function collectAffixes(
  entries: IdentityEntry[],
  affixes: AffixesByTriggerKind,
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
