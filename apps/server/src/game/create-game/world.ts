import { randomUUID } from "node:crypto";
import { resolveGameplayRules } from "@ai-trpg/engine/rules";
import { gamePlayers, games, worlds } from "../../db/schema";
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
    gameplayRules: resolveGameplayRules(world.gameplayRules),
    actions: [...world.actions],
  });

  const prompt = buildWorldSystemPrompt(world);
  await createWorldMemory(tx, gameId, { id: worldId, name: world.name }, prompt);
  return { playerId, worldId, prompt };
}
