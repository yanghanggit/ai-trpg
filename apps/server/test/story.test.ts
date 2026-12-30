import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { runStory } from "../src/game/agents/story/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { getGameMemories } from "../src/game/memory/store";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function call(name: string, args: Record<string, unknown>): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

class StoryService implements ChatCompletionService {
  private readonly script: ToolCall[][];
  calls = 0;
  tools: string[] = [];
  inputs: string[] = [];
  systemPrompts: string[] = [];

  constructor(script: ToolCall[][]) {
    this.script = [...script];
  }

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    this.inputs.push(request.inputMessage);
    this.systemPrompts.push(request.messages[0]?.content ?? "");
    const toolCalls = this.script.shift();
    if (!toolCalls) {
      throw new Error("story 脚本已耗尽");
    }
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

function storyScript(): ToolCall[][] {
  return [
    [call("list_memories", {})],
    [call("read_memory", { ownerType: "world", name: "灰烬测试局" })],
    [call("read_memory", { ownerType: "stage", name: "灰烬门廊" })],
    [call("read_memory", { ownerType: "stage", name: "断钟中殿" })],
    [call("read_memory", { ownerType: "actor", name: "守烬人" })],
    [call("read_memory", { ownerType: "actor", name: "提灯修士" })],
    [call("read_memory", { ownerType: "actor", name: "缄默抄经人" })],
    [call("read_events", {})],
    [call("submit_story", { story: "灰烬门廊的故事进行到这里。" })],
  ];
}

describe.skipIf(!testDatabaseUrl)("game story", () => {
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

  it("reads every memory and event, then returns a read-only story", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "story 测试局",
      world: TEST_WORLD,
    });

    const before = await getGameState(handle.db, created.game.slug);
    const beforeMemories = await getGameMemories(handle.db, created.game.id);
    expect(before.game.status).toBe("active");

    const service = new StoryService(storyScript());
    const result = await runStory(handle.db, created.game.slug, service);
    expect(result.gameStatus).toBe("active");
    expect(result.story).toContain("灰烬门廊");
    expect(result.memoriesRead).toHaveLength(6);
    expect(result.eventsRead).toBe(true);
    expect(result.iterations).toBe(9);
    // 故事整理的宪法带该局设定与自己的口径；任务提示词只放本回合事实。
    expect(service.systemPrompts[0]).toContain(TEST_WORLD.campaignSetting);
    expect(service.systemPrompts[0]).toBe(TEST_WORLD.functionPrompts.story);
    expect(service.inputs[0]).not.toContain(TEST_WORLD.campaignSetting);
    expect(service.tools).toEqual(
      expect.arrayContaining(["list_memories", "read_memory", "read_events", "submit_story"]),
    );

    const after = await getGameState(handle.db, created.game.slug);
    const afterMemories = await getGameMemories(handle.db, created.game.id);
    expect(after.game.version).toBe(before.game.version);
    expect(after.messages).toEqual(before.messages);
    expect(afterMemories).toEqual(beforeMemories);
  });
});
