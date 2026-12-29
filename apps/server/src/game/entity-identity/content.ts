import type { AffixesByTriggerKind } from "../kernel/affixes";
import type { Item, World } from "../world-definition/types";
import { normalizeEntityName } from "./normalize";
import type { IdentityEntry } from "./types";

/** 从 `World` 收集全部待判重的定义身份；道具不参与。 */
export function collectWorldIdentityEntries(world: World): IdentityEntry[] {
  const entries: IdentityEntry[] = [];

  entries.push(
    entry({
      kind: "world",
      key: world.key,
      name: world.name,
      path: ["name"],
    }),
  );

  world.stages.forEach((stage, stageIndex) => {
    entries.push(
      entry({
        kind: "stage",
        key: stage.key,
        name: stage.name,
        path: ["stages", stageIndex, "name"],
      }),
    );
    (stage.zones ?? []).forEach((zone, zoneIndex) => {
      entries.push(
        entry({
          kind: "zone",
          key: `${stage.key}/${zone.key}`,
          name: zone.name,
          scope: stage.key,
          path: ["stages", stageIndex, "zones", zoneIndex, "name"],
        }),
      );
      (zone.items ?? []).forEach((item, itemIndex) => {
        collectAffixes(entries, item.affixes, [
          "stages",
          stageIndex,
          "zones",
          zoneIndex,
          "items",
          itemIndex,
          "affixes",
        ]);
      });
      if (zone.scenery !== undefined) {
        collectAffixes(entries, zone.scenery.affixes, [
          "stages",
          stageIndex,
          "zones",
          zoneIndex,
          "scenery",
          "affixes",
        ]);
      }
    });
    (stage.gates ?? []).forEach((gate, gateIndex) => {
      entries.push(
        entry({
          kind: "gate",
          key: `${stage.key}/${gate.key}`,
          name: gate.name,
          scope: stage.key,
          path: ["stages", stageIndex, "gates", gateIndex, "name"],
        }),
      );
      if (gate.scenery !== undefined) {
        collectAffixes(entries, gate.scenery.affixes, [
          "stages",
          stageIndex,
          "gates",
          gateIndex,
          "scenery",
          "affixes",
        ]);
      }
    });
  });

  world.actors.forEach((actor, actorIndex) => {
    entries.push(
      entry({
        kind: "actor",
        key: actor.key,
        name: actor.name,
        path: ["actors", actorIndex, "name"],
      }),
    );
    (actor.statusEffects ?? []).forEach((effect, effectIndex) => {
      entries.push(
        entry({
          kind: "statusEffect",
          key: effect.key,
          name: effect.name,
          path: ["actors", actorIndex, "statusEffects", effectIndex, "name"],
        }),
      );
    });
    actor.inventory.forEach((item, itemIndex) => {
      collectAffixes(entries, item.affixes, [
        "actors",
        actorIndex,
        "inventory",
        itemIndex,
        "affixes",
      ]);
    });
  });

  return entries;
}

/** 世界里的道具定义（按 key 去重）；只用于记录，不判重。 */
export function collectWorldItemDefinitions(world: World): { key: string; name: string }[] {
  const seen = new Set<string>();
  const entries: { key: string; name: string }[] = [];
  const push = (item: Item): void => {
    const key = item.key.trim();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    entries.push({ key, name: item.name });
  };
  for (const actor of world.actors) {
    for (const item of actor.inventory) {
      push(item);
    }
  }
  for (const stage of world.stages) {
    for (const zone of stage.zones ?? []) {
      for (const item of zone.items ?? []) {
        push(item);
      }
      if (zone.scenery !== undefined) {
        push(zone.scenery);
      }
    }
    for (const gate of stage.gates ?? []) {
      if (gate.scenery !== undefined) {
        push(gate.scenery);
      }
    }
  }
  return entries;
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
