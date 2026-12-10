import type { AffixTriggers } from "../kernel/types";
import type { ItemDefinition, World } from "../world-definition";
import { affixDefinitionKey } from "./affix-key";
import { normalizeEntityName } from "./normalize";
import type { NameEntry } from "./types";

/** 从 `World` 收集全部待判重的名字；`path` 指回内容位置。 */
export function collectWorldNameEntries(world: World): NameEntry[] {
  const entries: NameEntry[] = [];

  entries.push(
    entry({
      kind: "world",
      name: world.worldName,
      scope: "global",
      definitionKey: `world:${world.contentKey}`,
      path: ["worldName"],
    }),
  );

  world.stages.forEach((stage, stageIndex) => {
    entries.push(
      entry({
        kind: "stage",
        name: stage.name,
        scope: "global",
        definitionKey: `stage:${stage.key}`,
        path: ["stages", stageIndex, "name"],
      }),
    );
    (stage.anchors ?? []).forEach((anchor, anchorIndex) => {
      const itemPath = ["stages", stageIndex, "anchors", anchorIndex, "items"];
      (anchor.items ?? []).forEach((item, itemIndex) => {
        collectItem(entries, item, {
          path: [...itemPath, itemIndex],
          scope: `item:stage:${stage.key}:anchor:${anchor.key}`,
        });
      });
    });
  });

  world.actors.forEach((actor, actorIndex) => {
    entries.push(
      entry({
        kind: "actor",
        name: actor.name,
        scope: "global",
        definitionKey: `actor:${actor.key}`,
        path: ["actors", actorIndex, "name"],
      }),
    );
    actor.inventory.forEach((item, itemIndex) => {
      collectItem(entries, item, {
        path: ["actors", actorIndex, "inventory", itemIndex],
        scope: `item:actor:${actor.key}`,
      });
    });
    (actor.statusEffects ?? []).forEach((effect, effectIndex) => {
      entries.push(
        entry({
          kind: "statusEffect",
          name: effect.name,
          scope: "global",
          definitionKey: `status:${effect.key}`,
          path: ["actors", actorIndex, "statusEffects", effectIndex, "name"],
        }),
      );
    });
  });

  return entries;
}

function collectItem(
  entries: NameEntry[],
  item: ItemDefinition,
  input: { path: (string | number)[]; scope: string },
): void {
  entries.push(
    entry({
      kind: "item",
      name: item.name,
      scope: input.scope,
      definitionKey: `item:${item.key}`,
      path: [...input.path, "name"],
    }),
  );
  collectAffixes(entries, item.affixes, [...input.path, "affixes"]);
}

function collectAffixes(
  entries: NameEntry[],
  affixes: AffixTriggers | undefined,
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
