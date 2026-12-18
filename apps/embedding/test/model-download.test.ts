import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { downloadEmbeddingModel } from "../src/download-model";
import { requiredLocalModelFiles } from "../src/local-provider";

describe("downloadEmbeddingModel", () => {
  it("downloads missing files, skips existing files, and validates the cache", async () => {
    const files = new Map(
      requiredLocalModelFiles("q8").map((file, index) => [file, `content-${index}`]),
    );
    const requests: string[] = [];
    const server = createServer((request, response) => {
      const path = request.url ?? "";
      requests.push(path);
      const suffix = "/resolve/main/";
      const at = path.indexOf(suffix);
      const file = at === -1 ? "" : path.slice(at + suffix.length);
      const body = files.get(file);
      if (!body) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "content-length": Buffer.byteLength(body) }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("测试服务未监听端口");
    }
    const cacheDir = mkdtempSync(join(tmpdir(), "embed-download-"));
    try {
      const first = await downloadEmbeddingModel({
        model: "Xenova/test-model",
        dtype: "q8",
        cacheDir,
        endpoint: `http://127.0.0.1:${address.port}`,
      });
      expect(first.downloaded).toEqual(requiredLocalModelFiles("q8"));
      expect(first.skipped).toEqual([]);
      expect(
        readFileSync(join(cacheDir, "Xenova/test-model/onnx/model_quantized.onnx"), "utf8"),
      ).toBe(files.get("onnx/model_quantized.onnx"));

      const second = await downloadEmbeddingModel({
        model: "Xenova/test-model",
        dtype: "q8",
        cacheDir,
        endpoint: `http://127.0.0.1:${address.port}`,
      });
      expect(second.downloaded).toEqual([]);
      expect(second.skipped).toEqual(requiredLocalModelFiles("q8"));
      expect(requests).toHaveLength(requiredLocalModelFiles("q8").length);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it("fails when a required file is missing on the server", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("测试服务未监听端口");
    }
    const cacheDir = mkdtempSync(join(tmpdir(), "embed-download-"));
    try {
      await expect(
        downloadEmbeddingModel({
          model: "Xenova/test-model",
          dtype: "q8",
          cacheDir,
          endpoint: `http://127.0.0.1:${address.port}`,
        }),
      ).rejects.toThrow("HTTP 404");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
