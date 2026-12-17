import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "../src/rag/constants";
import {
  assertLocalEmbeddingModel,
  DeterministicEmbeddingProvider,
  Semaphore,
  sharedTransformersEmbeddingProvider,
} from "../src/rag/embeddings";
import { personalCollection, worldCollection } from "../src/rag/knowledge";
import { contentHash, knowledgeBaseDocuments } from "../src/rag/store";

describe("rag documents", () => {
  it("normalizes content for stable hashes", () => {
    expect(contentHash("  同一段知识  ")).toBe(contentHash("同一段知识"));
    expect(contentHash("甲")).not.toBe(contentHash("乙"));
  });

  it("flattens a category map into independent documents", () => {
    const documents = knowledgeBaseDocuments(
      {
        建筑: ["钟楼在北侧。", "墓园在中庭。"],
        瘟疫: ["尸体撒石灰。"],
      },
      { source: "seed:test", docType: "lore" },
    );

    expect(documents).toHaveLength(3);
    expect(documents[0]).toMatchObject({
      content: "钟楼在北侧。",
      source: "seed:test",
      docType: "lore",
      metadata: { category: "建筑" },
    });
    expect(documents[2]?.metadata).toEqual({ category: "瘟疫" });
  });
});

describe("deterministic embedding provider", () => {
  it("returns fixed vectors for known texts", async () => {
    const alpha = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 0 ? 1 : 0));
    const beta = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 1 ? 1 : 0));
    const provider = new DeterministicEmbeddingProvider({
      vectors: { alpha, beta },
    });

    await expect(provider.embedDocuments(["alpha", "beta"])).resolves.toEqual([alpha, beta]);
    await expect(provider.embedQuery("alpha")).resolves.toEqual(alpha);
  });

  it("rejects vectors with the wrong dimension", async () => {
    const provider = new DeterministicEmbeddingProvider({
      vectors: { broken: [1, 0] },
    });
    await expect(provider.embedDocuments(["broken"])).rejects.toThrow("维度不匹配");
  });

  it("generates stable fallback vectors without a model", async () => {
    const provider = new DeterministicEmbeddingProvider();
    const first = await provider.embedQuery("同一段文字");
    const second = await provider.embedQuery("同一段文字");

    expect(first).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(first).toEqual(second);
    expect(first.some((value) => value !== 0)).toBe(true);
  });
});

describe("transformers embedding provider", () => {
  it("shares one provider instance across calls in the same process", () => {
    const first = sharedTransformersEmbeddingProvider();
    const second = sharedTransformersEmbeddingProvider();

    expect(first).toBe(second);
  });

  it("rejects a missing local model file instead of downloading it", () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "embed-cache-"));
    try {
      const dir = join(cacheDir, "Xenova/test-model");
      mkdirSync(join(dir, "onnx"), { recursive: true });
      for (const file of ["config.json", "tokenizer.json", "tokenizer_config.json"]) {
        writeFileSync(join(dir, file), "{}");
      }
      expect(() =>
        assertLocalEmbeddingModel({ model: "Xenova/test-model", dtype: "q8", cacheDir }),
      ).toThrow("model_quantized.onnx");

      writeFileSync(join(dir, "onnx", "model_quantized.onnx"), "");
      expect(() =>
        assertLocalEmbeddingModel({ model: "Xenova/test-model", dtype: "q8", cacheDir }),
      ).not.toThrow();
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it("queues tasks beyond the semaphore limit", async () => {
    const semaphore = new Semaphore(1);
    const order: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const first = semaphore.run(async () => {
      order.push("first:start");
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      order.push("first:end");
      return "first";
    });
    const second = semaphore.run(async () => {
      order.push("second:start");
      return "second";
    });

    await Promise.resolve();
    expect(order).toEqual(["first:start"]);
    releaseFirst?.();
    await expect(Promise.all([first, second])).resolves.toEqual(["first", "second"]);
    expect(order).toEqual(["first:start", "first:end", "second:start"]);
  });
});

describe("rag collections", () => {
  it("separates world and personal collections by content version and actor key", () => {
    expect(worldCollection("inn", "inn.v1")).toBe("world:inn:inn.v1");
    expect(personalCollection("inn", "inn.v1", "wenna")).toBe("actor:inn:inn.v1:wenna");
    expect(() => personalCollection("inn", "inn.v1", " ")).toThrow("personalCollection");
  });
});
