import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { parseContentPack } from "../src/content-pack";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { findGame } from "../src/game/persistence/games";
import { parseWorldContent } from "../src/game/world-definition";
import { createGameOp } from "../src/game-ops";
import { DEVELOPER_USER } from "../src/identity";
import {
  countCollection,
  DeterministicEmbeddingProvider,
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
  ensureKnowledgeBase,
  listCollectionDocuments,
  personalCollection,
  speechCollection,
  worldCollection,
} from "../src/rag";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

class CountingEmbeddingProvider implements EmbeddingProvider {
  readonly model = "test-embedding-v1";
  readonly dimensions = EMBEDDING_DIMENSIONS;
  documentCalls = 0;
  private readonly inner = new DeterministicEmbeddingProvider({ model: this.model });

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    this.documentCalls += 1;
    return this.inner.embedDocuments(texts);
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.inner.embedQuery(text);
  }
}

function worldWithKey(contentKey: string) {
  return parseWorldContent({
    ...TEST_WORLD,
    contentKey,
    contentVersion: `${contentKey}.v1`,
  });
}

describe.skipIf(!testDatabaseUrl)("建局按需同步知识库", () => {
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

  it("建局同步世界与个人知识，一致时跳过，内容变化时清掉旧行", async () => {
    const contentKey = `auto-sync-${Date.now()}`;
    const pack = parseContentPack({
      world: worldWithKey(contentKey),
      knowledge: { 地理: ["门廊在修道院南边。", "中殿有一口断钟。"] },
      personalKnowledge: {
        "ember-keeper": { 旧事: ["我曾在门廊下埋过一枚旧蜡封。"] },
      },
    });
    const provider = new CountingEmbeddingProvider();
    const worldCol = worldCollection(contentKey, `${contentKey}.v1`);
    const personalCol = personalCollection(contentKey, `${contentKey}.v1`, "ember-keeper");
    const baseInput = {
      username: DEVELOPER_USER.username,
      world: pack.world,
      knowledge: pack.knowledge,
      ...(pack.personalKnowledge === undefined
        ? {}
        : { personalKnowledge: pack.personalKnowledge }),
      knowledgeSource: "test:auto",
    };

    await createGameOp(
      handle.db,
      { ...baseInput, slug: `${contentKey}-a` },
      {
        knowledgeProvider: provider,
      },
    );
    expect(await countCollection(handle.db, worldCol)).toBe(2);
    expect(await countCollection(handle.db, personalCol)).toBe(1);
    expect(provider.documentCalls).toBe(2);

    await createGameOp(
      handle.db,
      { ...baseInput, slug: `${contentKey}-b` },
      {
        knowledgeProvider: provider,
      },
    );
    expect(provider.documentCalls).toBe(2);

    await createGameOp(
      handle.db,
      {
        ...baseInput,
        knowledge: { 地理: ["门廊在修道院南边。", "中殿的断钟早已碎裂。"] },
        slug: `${contentKey}-c`,
      },
      { knowledgeProvider: provider },
    );
    expect(provider.documentCalls).toBe(3);
    const documents = await listCollectionDocuments(handle.db, worldCol);
    expect(documents.map((doc) => doc.content).sort()).toEqual(
      ["中殿的断钟早已碎裂。", "门廊在修道院南边。"].sort(),
    );
    for (const document of documents) {
      expect(document.lexicalLength).toBeGreaterThan(0);
      expect(document.termCount).toBeGreaterThan(0);
    }
  });

  it("同步口语例句：元数据变化触发重建，旧条目清掉", async () => {
    const contentKey = `auto-speech-${Date.now()}`;
    const pack = parseContentPack({
      world: worldWithKey(contentKey),
      knowledge: { 地理: ["门廊在修道院南边。"] },
      speechExamples: {
        "ember-keeper": [
          { text: "先把斗篷上的灰拍掉。", actions: ["say"], tags: ["习惯", "冷淡"] },
          { text: "天冷了。" },
        ],
      },
    });
    const provider = new CountingEmbeddingProvider();
    const collection = speechCollection(contentKey, `${contentKey}.v1`, "ember-keeper");
    const input = {
      username: DEVELOPER_USER.username,
      world: pack.world,
      knowledge: pack.knowledge,
      ...(pack.speechExamples === undefined ? {} : { speechExamples: pack.speechExamples }),
      knowledgeSource: "test:auto-speech",
    };

    await createGameOp(
      handle.db,
      { ...input, slug: `${contentKey}-a` },
      {
        knowledgeProvider: provider,
      },
    );
    expect(await countCollection(handle.db, collection)).toBe(2);
    const documents = await listCollectionDocuments(handle.db, collection);
    expect(documents.map((doc) => doc.docType)).toEqual(["speech_example", "speech_example"]);
    expect(documents.map((doc) => doc.metadata.order).sort()).toEqual([0, 1]);
    expect(documents[0]?.metadata).toMatchObject({
      tags: ["习惯", "冷淡"],
      actions: ["say"],
      order: 0,
    });

    const before = provider.documentCalls;
    await createGameOp(
      handle.db,
      { ...input, slug: `${contentKey}-b` },
      {
        knowledgeProvider: provider,
      },
    );
    expect(provider.documentCalls).toBe(before);

    await createGameOp(
      handle.db,
      {
        ...input,
        speechExamples: {
          "ember-keeper": [{ text: "先把斗篷上的灰拍掉。", actions: ["whisper"], tags: ["习惯"] }],
        },
        slug: `${contentKey}-c`,
      },
      { knowledgeProvider: provider },
    );
    expect(provider.documentCalls).toBe(before + 1);
    const updated = await listCollectionDocuments(handle.db, collection);
    expect(updated.map((doc) => doc.content)).toEqual(["先把斗篷上的灰拍掉。"]);
    expect(updated[0]?.metadata).toMatchObject({
      actions: ["whisper"],
      tags: ["习惯"],
      order: 0,
    });
  });

  it("词法索引过期时重新同步", async () => {
    const contentKey = `auto-lexical-${Date.now()}`;
    const collection = worldCollection(contentKey, `${contentKey}.v1`);
    const knowledge = { 地理: ["门廊在修道院南边。"] };
    const provider = new DeterministicEmbeddingProvider({ model: "test-embedding-v1" });

    const first = await ensureKnowledgeBase(handle.db, provider, collection, knowledge);
    expect(first).toMatchObject({ action: "indexed", written: 1 });
    await handle.db.execute(
      sql`UPDATE "vector_documents" SET "lexical_length" = 0 WHERE "collection" = ${collection}`,
    );

    const repaired = await ensureKnowledgeBase(handle.db, provider, collection, knowledge);
    expect(repaired).toMatchObject({ action: "indexed", written: 1 });
    const [document] = await listCollectionDocuments(handle.db, collection);
    expect(document?.lexicalLength).toBeGreaterThan(0);
  });

  it("embedding 模型变化时整批改写为新模型", async () => {
    const contentKey = `auto-model-${Date.now()}`;
    const knowledge = { 地理: ["门廊在修道院南边。"] };
    const oldProvider = new DeterministicEmbeddingProvider({ model: "test-embedding-v1" });
    const newProvider = new DeterministicEmbeddingProvider({ model: "test-embedding-v2" });
    const collection = worldCollection(contentKey, `${contentKey}.v1`);

    const first = await ensureKnowledgeBase(handle.db, oldProvider, collection, knowledge);
    expect(first).toMatchObject({ action: "indexed", written: 1 });
    const second = await ensureKnowledgeBase(handle.db, newProvider, collection, knowledge);
    expect(second).toMatchObject({ action: "indexed", written: 1 });
    const [document] = await listCollectionDocuments(handle.db, collection);
    expect(document?.embeddingModel).toBe("test-embedding-v2");
  });

  it("embedding 失败时不建局", async () => {
    const contentKey = `auto-fail-${Date.now()}`;
    const world = worldWithKey(contentKey);
    const slug = `${contentKey}-fail`;
    const failing: EmbeddingProvider = {
      model: "test-embedding-v1",
      dimensions: EMBEDDING_DIMENSIONS,
      async embedDocuments(): Promise<number[][]> {
        throw new Error("embedding 服务不可达");
      },
      async embedQuery(): Promise<number[]> {
        throw new Error("embedding 服务不可达");
      },
    };

    await expect(
      createGameOp(
        handle.db,
        {
          username: DEVELOPER_USER.username,
          world,
          knowledge: { 地理: ["门廊在修道院南边。"] },
          slug,
        },
        { knowledgeProvider: failing },
      ),
    ).rejects.toThrow("embedding 服务不可达");
    expect(await findGame(handle.db, slug)).toBeUndefined();
    expect(await countCollection(handle.db, worldCollection(contentKey, `${contentKey}.v1`))).toBe(
      0,
    );
  });
});
