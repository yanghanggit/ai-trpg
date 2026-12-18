import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertLocalEmbeddingModel, Semaphore } from "../src/local-provider";

describe("local embedding model", () => {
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
