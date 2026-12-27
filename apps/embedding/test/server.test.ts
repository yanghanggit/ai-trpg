import type { AddressInfo } from "node:net";
import { EMBEDDING_DIMENSIONS } from "@ai-trpg/embedding/constants";
import { afterEach, describe, expect, it } from "vitest";
import { createEmbeddingServer, type EmbeddingServerProvider } from "../src/server";

const servers: ReturnType<typeof createEmbeddingServer>[] = [];

function fakeProvider(calls?: { inputType: string; input: unknown }[]): EmbeddingServerProvider {
  const vector = (value: number) => {
    const result = Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0);
    result[0] = value;
    return result;
  };
  return {
    model: "test-model",
    dtype: "q8",
    dimensions: EMBEDDING_DIMENSIONS,
    rerankModel: "test-rerank-model",
    rerankDtype: "q8",
    async embedDocuments(texts) {
      calls?.push({ inputType: "document", input: texts });
      return texts.map((_, index) => vector(index + 1));
    },
    async embedQuery(text) {
      calls?.push({ inputType: "query", input: text });
      return vector(9);
    },
    async rerank(query, documents) {
      calls?.push({ inputType: "rerank", input: { query, documents } });
      return documents.map((_, index) => index);
    },
  };
}

async function listen(provider: EmbeddingServerProvider): Promise<string> {
  const server = createEmbeddingServer({ provider });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

describe("embedding service server", () => {
  it("reports model and health", async () => {
    const baseUrl = await listen(fakeProvider());
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      model: "test-model",
      dtype: "q8",
      dimensions: EMBEDDING_DIMENSIONS,
      rerankModel: "test-rerank-model",
      rerankDtype: "q8",
    });
  });

  it("embeds documents in a batch", async () => {
    const calls: { inputType: string; input: unknown }[] = [];
    const baseUrl = await listen(fakeProvider(calls));
    const response = await fetch(`${baseUrl}/v1/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "test-model",
        input: ["甲", "乙"],
        inputType: "document",
      }),
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      data: { index: number; embedding: number[] }[];
    };
    expect(payload.data).toHaveLength(2);
    expect(payload.data[0]?.embedding[0]).toBe(1);
    expect(payload.data[1]?.embedding[0]).toBe(2);
    expect(calls).toEqual([{ inputType: "document", input: ["甲", "乙"] }]);
  });

  it("embeds a query string", async () => {
    const calls: { inputType: string; input: unknown }[] = [];
    const baseUrl = await listen(fakeProvider(calls));
    const response = await fetch(`${baseUrl}/v1/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "test-model", input: "铜钟", inputType: "query" }),
    });
    expect(response.status).toBe(200);
    expect(calls).toEqual([{ inputType: "query", input: "铜钟" }]);
  });

  it("reranks documents and returns scores in descending order", async () => {
    const calls: { inputType: string; input: unknown }[] = [];
    const baseUrl = await listen(fakeProvider(calls));
    const response = await fetch(`${baseUrl}/v1/rerank`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "test-rerank-model",
        query: "铜钟",
        documents: ["甲", "乙", "丙"],
      }),
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      model: "test-rerank-model",
      results: [
        { index: 2, relevanceScore: 2 },
        { index: 1, relevanceScore: 1 },
        { index: 0, relevanceScore: 0 },
      ],
    });
    expect(calls).toEqual([
      { inputType: "rerank", input: { query: "铜钟", documents: ["甲", "乙", "丙"] } },
    ]);
  });

  it("rejects model mismatch and invalid requests", async () => {
    const baseUrl = await listen(fakeProvider());
    const mismatch = await fetch(`${baseUrl}/v1/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "other-model", input: ["甲"] }),
    });
    expect(mismatch.status).toBe(400);
    await expect(mismatch.json()).resolves.toMatchObject({ error: "model_mismatch" });

    const badQuery = await fetch(`${baseUrl}/v1/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "test-model", input: ["甲"], inputType: "query" }),
    });
    expect(badQuery.status).toBe(400);

    const badRerank = await fetch(`${baseUrl}/v1/rerank`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "other-rerank", query: "铜钟", documents: ["甲"] }),
    });
    expect(badRerank.status).toBe(400);
    await expect(badRerank.json()).resolves.toMatchObject({ error: "model_mismatch" });

    const notFound = await fetch(`${baseUrl}/nope`);
    expect(notFound.status).toBe(404);
  });
});
