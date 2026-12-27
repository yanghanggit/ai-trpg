import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BELL_MONASTERY_WORLD,
  BROKEN_BRIDGE_INN_WORLD,
  CROW_GRAVE_WORLD,
} from "../seeds/dark-fantasy";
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
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { DeterministicEmbeddingProvider } from "../src/rag/embeddings";
import { personalCollection, worldCollection } from "../src/rag/knowledge";
import { deleteCollection, indexDocuments, searchDocuments } from "../src/rag/store";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function vector(index = 0): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, position) =>
    position === index ? 1 : 0,
  );
}

class KnowledgeService implements ChatCompletionService {
  private round = 0;
  /** 每次请求的完整消息，用来验证工具结果确实回到了 loop。 */
  readonly requests: { messages: readonly { type: string; content: string }[] }[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.round += 1;
    this.requests.push({ messages: request.messages });
    const toolCalls: ToolCall[] =
      this.round === 1
        ? [
            {
              id: randomUUID(),
              type: "function",
              function: {
                name: "query",
                arguments: JSON.stringify({ keywords: "尸体 处理" }),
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
              function: { name: "finish_turn", arguments: "{}" },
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
  private round = 0;
  readonly requests: { messages: readonly { type: string; content: string }[] }[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.round += 1;
    this.requests.push({ messages: request.messages });
    const toolCalls: ToolCall[] =
      this.round === 1
        ? [
            {
              id: randomUUID(),
              type: "function",
              function: {
                name: "recall_self",
                arguments: JSON.stringify({ keywords: "桥桩 锯断" }),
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
              function: { name: "finish_turn", arguments: "{}" },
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
      world: BELL_MONASTERY_WORLD,
    });
    const collection = worldCollection(created.world.key, created.game.contentVersion);
    const provider = new DeterministicEmbeddingProvider({
      vectors: {
        "尸体 处理": vector(),
        "瘟疫最盛时，修士在墓园地面撒石灰，把尸体压进乱葬坑。": vector(),
      },
    });
    await indexDocuments(handle.db, provider, collection, [
      {
        content: "瘟疫最盛时，修士在墓园地面撒石灰，把尸体压进乱葬坑。",
        docType: "knowledge",
      },
    ]);

    const service = new KnowledgeService();
    const result = await runAgentTurn(handle.db, created.game.slug, "奥德里克", service, {
      knowledgeProvider: provider,
    });
    expect(result.ok).toBe(true);

    // 检索结果作为 tool 消息回到第二轮请求；长期记忆只写整理后的检索记载，不写 tool 消息。
    const secondRound = service.requests[1]?.messages ?? [];
    const toolMessage = secondRound.find(
      (message) => message.type === "tool" && message.content.includes("世界知识检索"),
    );
    expect(toolMessage?.content).toContain("石灰");
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "奥德里克",
    );
    expect(memory?.messages.some((message) => message.type === "tool")).toBe(false);
    const recallsOf = async () => {
      const messages =
        (await getGameMemories(handle.db, created.game.id)).find((item) => item.name === "奥德里克")
          ?.messages ?? [];
      return messages.filter(
        (message) =>
          (message.metadata as { kind?: string } | undefined)?.kind === "world_knowledge_recall",
      );
    };
    expect(await recallsOf()).toHaveLength(1);
    expect((await recallsOf())[0]?.content).toContain("石灰");
    expect((await recallsOf())[0]?.content).toContain("世界记载");

    // 下一回合仍能从记忆里看到查到的记载；重复检索不会重复写入。
    const secondService = new KnowledgeService();
    await runAgentTurn(handle.db, created.game.slug, "奥德里克", secondService, {
      knowledgeProvider: provider,
    });
    const nextTurnMessages = secondService.requests[0]?.messages ?? [];
    expect(
      nextTurnMessages.some(
        (message) => message.type === "human" && message.content.includes("石灰"),
      ),
    ).toBe(true);
    expect(await recallsOf()).toHaveLength(1);
    // 这里借用了 seed 的真实 collection；测完清空，避免向测试库留下 orphan 文档。
    await deleteCollection(handle.db, collection);
  });

  it("persists actor knowledge access and scopes retrieval to it", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "知识门槛测试局",
      world: CROW_GRAVE_WORLD,
    });
    const state = await getGameStateSlice(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const karl = actors.find((actor) => actor.key === "karl");
    const eli = actors.find((actor) => actor.key === "eli");
    expect(karl?.knowledgeAccess).toEqual(["收尸人"]);
    expect(eli?.knowledgeAccess).toEqual([]);

    const collection = worldCollection(created.world.key, created.game.contentVersion);
    const provider = new DeterministicEmbeddingProvider({
      vectors: {
        "骨牌 划一道": vector(),
        "收尸人每收一具，就在骨牌上划一道。": vector(),
        "墓园的土很浅。": vector(1),
      },
    });
    await indexDocuments(handle.db, provider, collection, [
      { content: "收尸人每收一具，就在骨牌上划一道。", access: ["收尸人"] },
      { content: "墓园的土很浅。" },
    ]);

    const asKarl = await searchDocuments(handle.db, provider, collection, "骨牌 划一道", {
      topK: 5,
      access: karl?.knowledgeAccess ?? [],
    });
    expect(asKarl.map((result) => result.content)).toEqual([
      "收尸人每收一具，就在骨牌上划一道。",
      "墓园的土很浅。",
    ]);

    const asEli = await searchDocuments(handle.db, provider, collection, "骨牌 划一道", {
      topK: 5,
      access: eli?.knowledgeAccess ?? [],
    });
    expect(asEli.map((result) => result.content)).toEqual(["墓园的土很浅。"]);
    await deleteCollection(handle.db, collection);
  });

  it("lets an actor recall only its own personal knowledge", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "个人知识检索测试局",
      world: BROKEN_BRIDGE_INN_WORLD,
    });
    const provider = new DeterministicEmbeddingProvider({
      vectors: {
        "桥桩 锯断": vector(0),
        "你趁夜锯断了桥桩。": vector(0),
        "你赌输了钱，把骡子押给了南岸的盐仓。": vector(1),
      },
    });
    const wennaCollection = personalCollection(
      created.world.key,
      created.game.contentVersion,
      "wenna",
    );
    const gottCollection = personalCollection(
      created.world.key,
      created.game.contentVersion,
      "gott",
    );
    await indexDocuments(handle.db, provider, wennaCollection, [
      { content: "你趁夜锯断了桥桩。", docType: "personal_knowledge" },
    ]);
    await indexDocuments(handle.db, provider, gottCollection, [
      { content: "你赌输了钱，把骡子押给了南岸的盐仓。", docType: "personal_knowledge" },
    ]);

    const service = new PersonalKnowledgeService();
    const result = await runAgentTurn(handle.db, created.game.slug, "温娜", service, {
      knowledgeProvider: provider,
    });
    expect(result.ok).toBe(true);
    const secondRound = service.requests[1]?.messages ?? [];
    const toolMessage = secondRound.find(
      (message) => message.type === "tool" && message.content.includes("个人回忆"),
    );
    expect(toolMessage?.content).toContain("你趁夜锯断了桥桩。");
    expect(toolMessage?.content).not.toContain("骡子");
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "温娜",
    );
    expect(memory?.messages.some((message) => message.type === "tool")).toBe(false);
    const personalRecalls = (memory?.messages ?? []).filter(
      (message) =>
        (message.metadata as { kind?: string } | undefined)?.kind === "personal_knowledge_recall",
    );
    expect(personalRecalls).toHaveLength(1);
    expect(personalRecalls[0]?.content).toContain("桥桩");
    expect(personalRecalls[0]?.content).not.toContain("骡子");
    await deleteCollection(handle.db, wennaCollection);
    await deleteCollection(handle.db, gottCollection);
  });
});
