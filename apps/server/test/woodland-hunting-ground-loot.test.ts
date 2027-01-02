import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WOODLAND_HUNTING_GROUND_WORLD } from "../seeds/hunting-fantasy";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { declaredNames, failureReasons, strike } from "./death-report";
import { playerTurn } from "./player-turn";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 只回应死亡收尾与掉落推理；固定返回一件野猪材料。 */
class DropService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolNames = (request.tools ?? []).map((tool) => tool.function.name);
    const toolCalls: ToolCall[] = [];

    if (toolNames.includes("submit_condition")) {
      toolCalls.push({
        id: "condition-1",
        type: "function",
        function: {
          name: "submit_condition",
          arguments: JSON.stringify({
            condition: "侧躺在泥地上，鬃毛沾着泥与血。",
          }),
        },
      });
    }

    if (toolNames.includes("drop_materials")) {
      toolCalls.push({
        id: "drop-1",
        type: "function",
        function: {
          name: "drop_materials",
          arguments: JSON.stringify({
            items: [
              {
                key: "boar-tusk",
                name: "野猪獠牙",
                look: "沾着泥的弯獠牙，根处还带着血。",
                count: 1,
              },
            ],
          }),
        },
      });
    }

    if (toolNames.includes("finish_actor_death")) {
      toolCalls.push({
        id: "finish-1",
        type: "function",
        function: { name: "finish_actor_death", arguments: JSON.stringify({}) },
      });
    }

    if (toolCalls.length === 0 && toolNames.includes("submit_appearance")) {
      toolCalls.push({
        id: "appearance-1",
        type: "function",
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({ appearance: "侧躺在泥地上，鬃毛沾着泥与血。" }),
        },
      });
    }

    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("woodland hunting ground loot", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("击杀野猪后从尸体掉落道具搜走材料", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "狩猎奇幻 loot 测试局",
      world: WOODLAND_HUNTING_GROUND_WORLD,
    });
    const slug = created.game.slug;
    await takeActorControl(handle.db, slug, "岑七");

    // 活人不能搜刮。
    await expect(
      playerTurn(handle.db, slug, "岑七", { kind: "loot", target: "林野野猪" }),
    ).rejects.toThrow(/还活着，搜刮只对尸体/);

    const service = new DropService();
    const first = await strike(handle.db, slug, "岑七", "林野野猪", service);
    expect(declaredNames(first.deaths ?? [])).toEqual([]);

    const hit = await strike(handle.db, slug, "岑七", "林野野猪", service);
    expect(declaredNames(hit.deaths ?? [])).toEqual(["林野野猪"]);
    expect(hit.deaths?.[0]?.settlement?.dropped).toEqual(["野猪獠牙"]);
    expect(failureReasons(hit.deaths ?? [], "drop")).toEqual([]);

    const afterDeath = await getGameState(handle.db, slug);
    const stage = afterDeath.world.stages.find((candidate) => candidate.name === "林间猎场");
    const corpse = stage?.actors.find((actor) => actor.name === "林野野猪");
    const material = corpse?.droppedItems.find((item) => item.name === "野猪獠牙");
    expect(material?.kind).toBe("material");
    expect(material?.components).toEqual([]);

    const looted = await playerTurn(handle.db, slug, "岑七", {
      kind: "loot",
      target: "林野野猪",
    });
    expect(looted.ok).toBe(true);

    const afterLoot = await getGameState(handle.db, slug);
    const hunter = afterLoot.world.stages
      .flatMap((current) => current.actors)
      .find((actor) => actor.name === "岑七");
    const carried = hunter?.items.find((item) => item.name === "野猪獠牙");
    expect(carried?.kind).toBe("material");
    expect(afterLoot.messages.some((message) => message.kind === "loot")).toBe(true);

    const corpseAfter = afterLoot.world.stages
      .flatMap((current) => current.actors)
      .find((actor) => actor.name === "林野野猪");
    expect(corpseAfter?.droppedItems).toEqual([]);
  });
});
