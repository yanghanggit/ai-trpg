import { randomUUID } from "node:crypto";
import { validateAffixPlugin } from "@ai-trpg/engine/affixes/engine";
import { RulePluginError } from "@ai-trpg/engine/plugins/registry";
import { resolveGameplayRules } from "@ai-trpg/engine/rule-slots";
import { gamePlayers, games, worlds } from "../../db/schema";
import type { Item } from "../kernel/item-state";
import { buildWorldSystemPrompt } from "../memory/prompts";
import { createWorldMemory } from "../memory/store";
import { allocateEntitySeq } from "../persistence/entity-seq";
import type { Executor } from "../persistence/rows";
import type { World } from "../world-definition/types";

/** 建局根行与 world 记忆；返回 world id 与建局时的 system prompt。 */
export async function createGameWorld(
  tx: Executor,
  input: { gameId: string; ownerId: string; slug: string; name: string; world: World },
): Promise<{ playerId: string; worldId: string; prompt: string }> {
  const { gameId, ownerId, slug, name, world } = input;
  const playerId = randomUUID();
  const worldId = randomUUID();
  const gameplayRules = resolveGameplayRules(world.gameplayRules);
  validateWorldAffixPlugins(world);

  await tx.insert(games).values({
    id: gameId,
    ownerId,
    slug,
    name,
    status: "active",
    contentVersion: world.contentVersion,
    version: 0,
  });
  await tx.insert(gamePlayers).values({ id: playerId, gameId, userId: ownerId });
  await tx.insert(worlds).values({
    id: worldId,
    seq: await allocateEntitySeq(tx, gameId),
    gameId,
    name: world.name,
    key: world.key,
    profile: world.profile,
    campaignSetting: world.campaignSetting,
    globalRules: world.globalRules,
    functionPrompts: world.functionPrompts,
    gameplayRules,
    actions: [...world.actions],
  });

  const prompt = buildWorldSystemPrompt(world);
  await createWorldMemory(tx, gameId, { id: worldId, name: world.name }, prompt);
  return { playerId, worldId, prompt };
}

function validateWorldAffixPlugins(world: World): void {
  const inspectItem = (item: Item, path: string): void => {
    for (const [trigger, affixes] of Object.entries(item.affixes ?? {})) {
      affixes?.forEach((affix, affixIndex) => {
        affix.ops?.forEach((op, opIndex) => {
          if (op.kind !== "damage") {
            return;
          }
          try {
            validateAffixPlugin(op);
          } catch (error) {
            if (!(error instanceof RulePluginError)) {
              throw error;
            }
            throw new RulePluginError(
              `${path}.affixes.${trigger}[${affixIndex}].ops[${opIndex}]（词缀 ${affix.key}）: ${error.message}`,
            );
          }
        });
      });
    }
    (item.components ?? []).forEach((child, index) => {
      inspectItem(child, `${path}.components[${index}]`);
    });
  };

  world.actors.forEach((actor, actorIndex) => {
    actor.inventory.forEach((item, itemIndex) => {
      inspectItem(item, `actors[${actorIndex}].inventory[${itemIndex}]`);
    });
  });
  world.stages.forEach((stage, stageIndex) => {
    (stage.zones ?? []).forEach((zone, zoneIndex) => {
      (zone.items ?? []).forEach((item, itemIndex) => {
        inspectItem(item, `stages[${stageIndex}].zones[${zoneIndex}].items[${itemIndex}]`);
      });
    });
    (stage.gates ?? []).forEach((gate, gateIndex) => {
      (gate.items ?? []).forEach((item, itemIndex) => {
        inspectItem(item, `stages[${stageIndex}].gates[${gateIndex}].items[${itemIndex}]`);
      });
    });
  });
}
