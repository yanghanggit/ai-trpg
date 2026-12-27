import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { EMBEDDING_DIMENSIONS } from "@ai-trpg/embedding/constants";
import { HttpEmbeddingProvider } from "@ai-trpg/embedding/http-provider";
import { afterEach, describe, expect, it } from "vitest";

const servers: Server[] = [];

async function startStub(
  handler: (body: unknown) => { status?: number; payload: unknown },
): Promise<string> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
      const result = handler(body);
      const text = JSON.stringify(result.payload);
      response.writeHead(result.status ?? 200, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(text),
      });
      response.end(text);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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

function vector(seed: number): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 0 ? seed : 0.01));
}

describe("HttpEmbeddingProvider", () => {
  it("sends documents as a batch and returns vectors in index order", async () => {
    const requests: unknown[] = [];
    const baseUrl = await startStub((body) => {
      requests.push(body);
      return {
        payload: {
          model: "test-model",
          data: [
            { index: 1, embedding: vector(2) },
            { index: 0, embedding: vector(1) },
          ],
        },
      };
    });
    const provider = new HttpEmbeddingProvider({
      baseUrl,
      model: "test-model",
      dimensions: EMBEDDING_DIMENSIONS,
    });

    const embeddings = await provider.embedDocuments([" 甲 ", "乙"]);
    expect(requests).toEqual([{ model: "test-model", input: ["甲", "乙"], inputType: "document" }]);
    expect(embeddings).toHaveLength(2);
    expect(embeddings[0]?.[0]).toBe(1);
    expect(embeddings[1]?.[0]).toBe(2);
  });

  it("sends queries with inputType query", async () => {
    const requests: unknown[] = [];
    const baseUrl = await startStub((body) => {
      requests.push(body);
      return { payload: { model: "test-model", data: [{ index: 0, embedding: vector(1) }] } };
    });
    const provider = new HttpEmbeddingProvider({ baseUrl, model: "test-model" });

    const embedding = await provider.embedQuery("铜钟");
    expect(requests).toEqual([{ model: "test-model", input: "铜钟", inputType: "query" }]);
    expect(embedding).toHaveLength(EMBEDDING_DIMENSIONS);
  });

  it("sends rerank requests and aligns scores by document index", async () => {
    const requests: unknown[] = [];
    const baseUrl = await startStub((body) => {
      requests.push(body);
      return {
        payload: {
          model: "rerank-model",
          results: [
            { index: 1, relevanceScore: 0.9 },
            { index: 0, relevanceScore: 0.1 },
          ],
        },
      };
    });
    const provider = new HttpEmbeddingProvider({
      baseUrl,
      model: "test-model",
      rerankModel: "rerank-model",
    });

    await expect(provider.rerank(" 铜钟 ", [" 甲 ", "乙"])).resolves.toEqual([0.1, 0.9]);
    expect(requests).toEqual([{ model: "rerank-model", query: "铜钟", documents: ["甲", "乙"] }]);
  });

  it("returns an empty result without calling the service", async () => {
    const provider = new HttpEmbeddingProvider({
      baseUrl: "http://127.0.0.1:1",
      fetchImpl: async () => {
        throw new Error("should not be called");
      },
    });
    await expect(provider.embedDocuments([])).resolves.toEqual([]);
  });

  it("maps service errors and timeouts to clear errors", async () => {
    const baseUrl = await startStub(() => ({
      status: 400,
      payload: { error: "model_mismatch", message: "模型不一致" },
    }));
    const provider = new HttpEmbeddingProvider({ baseUrl, model: "test-model" });
    await expect(provider.embedQuery("甲")).rejects.toThrow("模型不一致");

    const slowProvider = new HttpEmbeddingProvider({
      baseUrl: "http://127.0.0.1:1",
      model: "test-model",
      timeoutMs: 1,
      fetchImpl: ((_input: string | URL | Request, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        })) as typeof fetch,
    });
    await expect(slowProvider.embedQuery("甲")).rejects.toThrow("embedding 服务不可达");
  });
});
