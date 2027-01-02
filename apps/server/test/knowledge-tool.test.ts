import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { EMBEDDING_DIMENSIONS } from "@ai-trpg/embedding/constants";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { runAgentTurn } from "../src/game/agents/actor-turn/turn";
import { createGame } from "../src/game/create-game";
import { getGameStateSlice } from "../src/game/game-state";
import { getGameMemories } from "../src/game/memory/store";
import { releaseActorControl } from "../src/game/persistence/actor-controls";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { DeterministicEmbeddingProvider } from "../src/rag/embeddings";
import { personalCollection, worldCollection } from "../src/rag/knowledge";
import { deleteCollection, indexDocuments, searchDocuments } from "../src/rag/store";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function vector(index = 0): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, position) =>
    position === index ? 1 : 0,
  );
}

class KnowledgeService implements ChatCompletionService {
  private iteration = 0;
  /** 每次请求的完整消息，用来验证工具结果确实回到了 loop。 */
  readonly requests: { messages: readonly { type: string; content: string }[] }[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.iteration += 1;
    this.requests.push({ messages: request.messages });
    const toolCalls: ToolCall[] =
      this.iteration === 1
        ? [
            {
              id: randomUUID(),
              type: "function",
              function: {
                name: "query",
                arguments: JSON.stringify({ keywords: ["测试", "检索"] }),
              },
            },
          ]
        : [
            {
              id: randomUUID(),
              type: "function",
              function: { name: "wait", arguments: "{}" },
            },
            {
              id: randomUUID(),
              type: "function",
              function: { name: "finish_actor_turn", arguments: "{}" },
            },
          ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

class PersonalKnowledgeService implements ChatCompletionService {
  private iteration = 0;
  readonly requests: { messages: readonly { type: string; content: string }[] }[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.iteration += 1;
    this.requests.push({ messages: request.messages });
    const toolCalls: ToolCall[] =
      this.iteration === 1
        ? [
            {
              id: randomUUID(),
              type: "function",
              function: {
                name: "recall_self",
                arguments: JSON.stringify({ keywords: ["私人", "旧事"] }),
              },
            },
          ]
        : [
            {
              id: randomUUID(),
              type: "function",
              function: { name: "wait", arguments: "{}" },
            },
            {
              id: randomUUID(),
              type: "function",
              function: { name: "finish_actor_turn", arguments: "{}" },
            },
          ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("knowledge retrieval tool", () => {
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

  it("lets a native actor query public knowledge during its plan", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "知识检索工具测试局",
      world: TEST_WORLD,
    });
    const collection = worldCollection(created.world.key, created.game.contentVersion);
    const provider = new DeterministicEmbeddingProvider({
      vectors: {
        "测试 检索": vector(),
        "测试检索：灰烬落在石阶上。": vector(),
      },
    });
    await indexDocuments(handle.db, provider, collection, [
      {
        content: "测试检索：灰烬落在石阶上。",
        docType: "knowledge",
      },
    ]);

    await releaseActorControl(handle.db, created.game.slug, "守烬人");
    const service = new KnowledgeService();
    const result = await runAgentTurn(handle.db, created.game.slug, "守烬人", service, {
      knowledgeProvider: provider,
    });
    expect(result.ok).toBe(true);

    // 检索结果作为 tool 消息回到第二次迭代请求；长期记忆只写整理后的检索记载，不写 tool 消息。
    const secondRound = service.requests[1]?.messages ?? [];
    const toolMessage = secondRound.find(
      (message) => message.type === "tool" && message.content.includes("世界知识检索"),
    );
    expect(toolMessage?.content).toContain("灰烬");
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "守烬人",
    );
    expect(memory?.messages.some((message) => message.type === "tool")).toBe(false);
    const recallsOf = async () => {
      const messages =
        (await getGameMemories(handle.db, created.game.id)).find((item) => item.name === "守烬人")
          ?.messages ?? [];
      return messages.filter(
        (message) =>
          (message.metadata as { kind?: string } | undefined)?.kind === "world_knowledge_recall",
      );
    };
    expect(await recallsOf()).toHaveLength(1);
    expect((await recallsOf())[0]?.content).toContain("灰烬");
    expect((await recallsOf())[0]?.content).toContain("世界记载");

    // 下一回合仍能从记忆里看到查到的记载；重复检索不会重复写入。
    const secondService = new KnowledgeService();
    await runAgentTurn(handle.db, created.game.slug, "守烬人", secondService, {
      knowledgeProvider: provider,
    });
    const nextTurnMessages = secondService.requests[0]?.messages ?? [];
    expect(
      nextTurnMessages.some(
        (message) => message.type === "human" && message.content.includes("灰烬"),
      ),
    ).toBe(true);
    expect(await recallsOf()).toHaveLength(1);
    await deleteCollection(handle.db, collection);
  });

  it("persists actor knowledge access and scopes retrieval to it", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) => {
        if (actor.name === "守烬人") {
          return { ...actor, knowledgeAccess: ["识字"] };
        }
        if (actor.name === "提灯修士") {
          return { ...actor, knowledgeAccess: [] };
        }
        return actor;
      }),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "知识门槛测试局",
      world,
    });
    const state = await getGameStateSlice(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const keeper = actors.find((actor) => actor.key === "ember-keeper");
    const monk = actors.find((actor) => actor.key === "lantern-monk");
    expect(keeper?.knowledgeAccess).toEqual(["识字"]);
    expect(monk?.knowledgeAccess).toEqual([]);

    const collection = worldCollection(created.world.key, created.game.contentVersion);
    await deleteCollection(handle.db, collection);
    const provider = new DeterministicEmbeddingProvider({
      vectors: {
        "事实 检索": vector(),
        "只有识字者能读到这条事实。": vector(),
        "所有人都能读到这条事实。": vector(1),
      },
    });
    await indexDocuments(handle.db, provider, collection, [
      { content: "只有识字者能读到这条事实。", access: ["识字"] },
      { content: "所有人都能读到这条事实。" },
    ]);

    const asKeeper = await searchDocuments(handle.db, provider, collection, "事实 检索", {
      topK: 5,
      access: keeper?.knowledgeAccess ?? [],
    });
    expect(asKeeper.map((result) => result.content)).toEqual([
      "只有识字者能读到这条事实。",
      "所有人都能读到这条事实。",
    ]);

    const asMonk = await searchDocuments(handle.db, provider, collection, "事实 检索", {
      topK: 5,
      access: monk?.knowledgeAccess ?? [],
    });
    expect(asMonk.map((result) => result.content)).toEqual(["所有人都能读到这条事实。"]);
    await deleteCollection(handle.db, collection);
  });

  it("lets an actor recall only its own personal knowledge", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "个人知识检索测试局",
      world: TEST_WORLD,
    });
    const provider = new DeterministicEmbeddingProvider({
      vectors: {
        "私人 旧事": vector(0),
        "你记得一条私人的旧事。": vector(0),
        "另一条无关的旧事。": vector(1),
      },
    });
    const keeperCollection = personalCollection(
      created.world.key,
      created.game.contentVersion,
      "ember-keeper",
    );
    const monkCollection = personalCollection(
      created.world.key,
      created.game.contentVersion,
      "lantern-monk",
    );
    await indexDocuments(handle.db, provider, keeperCollection, [
      { content: "你记得一条私人的旧事。", docType: "personal_knowledge" },
    ]);
    await indexDocuments(handle.db, provider, monkCollection, [
      { content: "另一条无关的旧事。", docType: "personal_knowledge" },
    ]);

    await releaseActorControl(handle.db, created.game.slug, "守烬人");
    const service = new PersonalKnowledgeService();
    const result = await runAgentTurn(handle.db, created.game.slug, "守烬人", service, {
      knowledgeProvider: provider,
    });
    expect(result.ok).toBe(true);
    const secondRound = service.requests[1]?.messages ?? [];
    const toolMessage = secondRound.find(
      (message) => message.type === "tool" && message.content.includes("个人回忆"),
    );
    expect(toolMessage?.content).toContain("你记得一条私人的旧事。");
    expect(toolMessage?.content).not.toContain("无关");
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "守烬人",
    );
    expect(memory?.messages.some((message) => message.type === "tool")).toBe(false);
    const personalRecalls = (memory?.messages ?? []).filter(
      (message) =>
        (message.metadata as { kind?: string } | undefined)?.kind === "personal_knowledge_recall",
    );
    expect(personalRecalls).toHaveLength(1);
    expect(personalRecalls[0]?.content).toContain("私人");
    expect(personalRecalls[0]?.content).not.toContain("无关");
    await deleteCollection(handle.db, keeperCollection);
    await deleteCollection(handle.db, monkCollection);
  });
});
