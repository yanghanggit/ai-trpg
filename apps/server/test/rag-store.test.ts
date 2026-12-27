import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { EMBEDDING_DIMENSIONS } from "@ai-trpg/embedding/constants";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { runMigrations } from "../src/db/migrate";
import { DeterministicEmbeddingProvider } from "../src/rag/embeddings";
import {
  countCollection,
  deleteCollection,
  indexDocuments,
  searchDocuments,
} from "../src/rag/store";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const baseCollection = `test:rag:${Date.now()}:${Math.random().toString(36).slice(2)}`;
const otherCollection = `${baseCollection}:other`;
const syncCollection = `${baseCollection}:sync`;
const accessCollection = `${baseCollection}:access`;
const rerankCollection = `${baseCollection}:rerank`;
const lexicalCollection = `${baseCollection}:lexical`;

function vector(values: Record<number, number>): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => values[index] ?? 0);
}

const alpha = vector({ 0: 1 });
const beta = vector({ 1: 1 });
const gamma = vector({ 0: 0.8, 1: 0.2 });
const query = vector({ 0: 1 });

function makeProvider(model = "test-embedding-v1") {
  return new DeterministicEmbeddingProvider({
    model,
    vectors: {
      alpha,
      beta,
      gamma,
      query,
    },
  });
}

describe.skipIf(!testDatabaseUrl)("pgvector rag store", () => {
  let handle: DatabaseHandle;
  const provider = makeProvider();

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await deleteCollection(handle.db, baseCollection);
    await deleteCollection(handle.db, otherCollection);
    await deleteCollection(handle.db, syncCollection);
    await deleteCollection(handle.db, accessCollection);
    await deleteCollection(handle.db, rerankCollection);
    await deleteCollection(handle.db, lexicalCollection);
  });

  afterAll(async () => {
    await deleteCollection(handle.db, baseCollection);
    await deleteCollection(handle.db, otherCollection);
    await deleteCollection(handle.db, syncCollection);
    await deleteCollection(handle.db, accessCollection);
    await deleteCollection(handle.db, rerankCollection);
    await deleteCollection(handle.db, lexicalCollection);
    await handle.pool.end();
  });

  it("indexes documents and ranks them by cosine similarity", async () => {
    await indexDocuments(handle.db, provider, baseCollection, [
      { content: "alpha", docType: "lore", metadata: { category: "测试" } },
      { content: "beta", docType: "lore", metadata: { category: "测试" } },
      { content: "gamma", docType: "lore", metadata: { category: "测试" } },
    ]);

    const results = await searchDocuments(handle.db, provider, baseCollection, "query", {
      topK: 3,
    });

    expect(results.map((result) => result.content)).toEqual(["alpha", "gamma", "beta"]);
    expect(results[0]?.similarity).toBeCloseTo(1, 5);
    expect(results[1]?.similarity).toBeGreaterThan(0.9);
  });

  it("uses lexical recall to surface relevant documents and keeps access filters", async () => {
    const lexicalProvider = new DeterministicEmbeddingProvider({
      model: provider.model,
      vectors: {
        "alpha note": alpha,
        "old bridge collapse": gamma,
        "secret bridge collapse": beta,
        bridge: query,
      },
    });
    await indexDocuments(handle.db, lexicalProvider, lexicalCollection, [
      { content: "alpha note" },
      { content: "old bridge collapse" },
      { content: "secret bridge collapse", access: ["学者"] },
    ]);

    const publicResults = await searchDocuments(
      handle.db,
      lexicalProvider,
      lexicalCollection,
      "bridge",
      { topK: 1, access: [] },
    );
    expect(publicResults.map((result) => result.content)).toEqual(["old bridge collapse"]);
    expect(publicResults[0]?.similarity).toBeGreaterThan(0.9);

    const scholarResults = await searchDocuments(
      handle.db,
      lexicalProvider,
      lexicalCollection,
      "bridge",
      { topK: 2, access: ["学者"] },
    );
    expect(scholarResults.map((result) => result.content).sort()).toEqual([
      "old bridge collapse",
      "secret bridge collapse",
    ]);

    const thresholded = await searchDocuments(
      handle.db,
      lexicalProvider,
      lexicalCollection,
      "bridge",
      { topK: 1, access: [], minSimilarity: 0.99 },
    );
    expect(thresholded.map((result) => result.content)).toEqual(["alpha note"]);
  });

  it("reranks a larger candidate pool and backfills items outside vector topK", async () => {
    await indexDocuments(handle.db, provider, rerankCollection, [
      { content: "alpha" },
      { content: "beta" },
      { content: "gamma" },
    ]);
    const rerankProvider = new DeterministicEmbeddingProvider({
      model: provider.model,
      vectors: {
        alpha,
        beta,
        gamma,
        query,
      },
      rerank: (_query, documents) => {
        const scores: Record<string, number> = { alpha: 0, beta: 2, gamma: 1 };
        return documents.map((document) => scores[document] ?? 0);
      },
    });

    const reranked = await searchDocuments(handle.db, rerankProvider, rerankCollection, "query", {
      topK: 2,
    });
    expect(reranked.map((result) => result.content)).toEqual(["beta", "gamma"]);

    const vectorOnly = await searchDocuments(handle.db, rerankProvider, rerankCollection, "query", {
      topK: 2,
      rerank: false,
    });
    expect(vectorOnly.map((result) => result.content)).toEqual(["alpha", "gamma"]);
  });

  it("is idempotent for repeated ingestion", async () => {
    const result = await indexDocuments(handle.db, provider, baseCollection, [
      { content: "alpha", docType: "lore" },
    ]);

    expect(result.written).toBe(1);
    expect(await countCollection(handle.db, baseCollection)).toBe(3);
  });

  it("isolates collections and filters by docType", async () => {
    await indexDocuments(handle.db, provider, otherCollection, [{ content: "beta" }]);

    const isolated = await searchDocuments(handle.db, provider, otherCollection, "query", {
      topK: 3,
    });
    expect(isolated.map((result) => result.content)).toEqual(["beta"]);

    const filtered = await searchDocuments(handle.db, provider, baseCollection, "query", {
      topK: 3,
      docType: "missing",
    });
    expect(filtered).toEqual([]);
  });

  it("filters by embedding model and applies a similarity threshold", async () => {
    const otherModel = makeProvider("test-embedding-v2");
    const wrongModel = await searchDocuments(handle.db, otherModel, baseCollection, "query", {
      topK: 3,
    });
    expect(wrongModel).toEqual([]);

    const thresholded = await searchDocuments(handle.db, provider, baseCollection, "query", {
      topK: 3,
      minSimilarity: 0.9,
    });
    expect(thresholded.map((result) => result.content)).toEqual(["alpha", "gamma"]);
  });

  it("deletes a whole collection", async () => {
    expect(await deleteCollection(handle.db, baseCollection)).toBe(3);
    expect(await countCollection(handle.db, baseCollection)).toBe(0);
  });

  // seed 入库是“同步”而不是“追加”：改文案、删条目都要把旧行带走，
  // 否则被删掉的知识会继续被检索到。
  it("prunes documents that are missing from the batch", async () => {
    await indexDocuments(
      handle.db,
      provider,
      syncCollection,
      [{ content: "alpha" }, { content: "beta" }, { content: "gamma" }],
      { pruneMissing: true },
    );

    const result = await indexDocuments(
      handle.db,
      provider,
      syncCollection,
      [{ content: "alpha" }],
      { pruneMissing: true },
    );

    expect(result.written).toBe(1);
    expect(result.removed).toBe(2);
    const remaining = await searchDocuments(handle.db, provider, syncCollection, "query", {
      topK: 5,
    });
    expect(remaining.map((entry) => entry.content)).toEqual(["alpha"]);
  });

  it("keeps other documents when pruning is off", async () => {
    const result = await indexDocuments(handle.db, provider, syncCollection, [{ content: "beta" }]);
    expect(result.removed).toBe(0);
    expect(await countCollection(handle.db, syncCollection)).toBe(2);
  });

  it("empties the collection when syncing an empty batch", async () => {
    const result = await indexDocuments(handle.db, provider, syncCollection, [], {
      pruneMissing: true,
    });
    expect(result.written).toBe(0);
    expect(result.removed).toBe(2);
    expect(await countCollection(handle.db, syncCollection)).toBe(0);
  });

  it("filters by access tags with OR semantics and updates them on resync", async () => {
    await indexDocuments(handle.db, provider, accessCollection, [
      { content: "alpha" },
      { content: "beta", access: ["医者"] },
      { content: "gamma", access: ["学者"] },
    ]);

    const common = await searchDocuments(handle.db, provider, accessCollection, "query", {
      topK: 3,
      access: [],
    });
    expect(common.map((result) => result.content)).toEqual(["alpha"]);

    const healer = await searchDocuments(handle.db, provider, accessCollection, "query", {
      topK: 3,
      access: ["医者"],
    });
    expect(healer.map((result) => result.content)).toEqual(["alpha", "beta"]);

    const scholar = await searchDocuments(handle.db, provider, accessCollection, "query", {
      topK: 3,
      access: ["学者"],
    });
    expect(scholar.map((result) => result.content)).toEqual(["alpha", "gamma"]);

    // 缺省访问 = 管理端全量。
    const admin = await searchDocuments(handle.db, provider, accessCollection, "query", {
      topK: 3,
    });
    expect(admin.map((result) => result.content)).toEqual(["alpha", "gamma", "beta"]);

    // 只改门槛不改正文时，upsert 也要把 access 更新掉。
    await indexDocuments(
      handle.db,
      provider,
      accessCollection,
      [
        { content: "alpha", access: ["识字"] },
        { content: "beta", access: ["医者"] },
        { content: "gamma", access: ["学者"] },
      ],
      { pruneMissing: true },
    );
    const commonAfter = await searchDocuments(handle.db, provider, accessCollection, "query", {
      topK: 3,
      access: [],
    });
    expect(commonAfter).toEqual([]);
  });
});
