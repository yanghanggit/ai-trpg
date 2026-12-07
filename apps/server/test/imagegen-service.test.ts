import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ImageAssetStore,
  ImageGenError,
  type ImageGenerationRequest,
  ImageGenerationService,
  type ImageModelCapabilities,
  type ImageModelInfo,
  type ImageParamValue,
  type ImageProvider,
  type ProviderGeneration,
  type ProviderStatus,
} from "../src/imagegen";

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const temporaryDirs: string[] = [];

async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ai-trpg-service-"));
  temporaryDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const DEFAULT_CAPABILITIES: ImageModelCapabilities = {
  sources: ["text2image", "image_edit"],
  aspectRatios: ["1:1"],
  resolutions: [],
  defaultResolution: undefined,
  outputFormats: ["png"],
  maxInputImages: 3,
  features: [],
};

type FakeProviderOptions = {
  id?: string;
  modelId?: string;
  capabilities?: Partial<ImageModelCapabilities>;
};

class FakeProvider implements ImageProvider {
  readonly id: string;
  readonly modelId: string;
  readonly capabilities: ImageModelCapabilities;
  readonly requests: ImageGenerationRequest[] = [];

  constructor(options: FakeProviderOptions = {}) {
    this.id = options.id ?? "fake-provider";
    this.modelId = options.modelId ?? "fake-model";
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
  }

  listModels(): readonly ImageModelInfo[] {
    return [
      {
        id: this.modelId,
        label: "Fake",
        provider: this.id,
        capabilities: this.capabilities,
      },
    ];
  }

  supports(model: string): boolean {
    return model === this.modelId;
  }

  async generate(request: ImageGenerationRequest): Promise<ProviderGeneration> {
    this.requests.push(request);
    if (request.prompt.includes("bad")) {
      throw new ImageGenError("fake", "预测失败", { kind: "model" });
    }
    const params: Record<string, ImageParamValue> = {
      aspectRatio: request.aspectRatio ?? "1:1",
      outputFormat: request.outputFormat ?? "png",
    };
    if (request.resolution !== undefined) {
      params.resolution = request.resolution;
    }
    if (request.seed !== undefined) {
      params.seed = request.seed;
    }
    return {
      predictionId: `prediction-${this.requests.length}`,
      model: this.modelId,
      modelRef: `fake/${this.modelId}`,
      outputUrls: ["https://cdn.example/result.png"],
      params,
      providerOptions: { ...(request.providerOptions ?? {}) },
      logs: "",
      metrics: {},
      elapsedMs: 5,
    };
  }

  async checkConnection(): Promise<ProviderStatus> {
    return { ok: true, latencyMs: 1, detail: "HTTP 200" };
  }
}

function imageResponse(): Response {
  return new Response(PNG_BYTES, {
    status: 200,
    headers: { "content-type": "image/png", "content-length": String(PNG_BYTES.length) },
  });
}

async function makeService(
  options: {
    providers?: readonly ImageProvider[];
    config?: ConstructorParameters<typeof ImageGenerationService>[0]["config"];
  } = {},
): Promise<{ service: ImageGenerationService; store: ImageAssetStore }> {
  const store = new ImageAssetStore({ dir: await temporaryDir() });
  const service = new ImageGenerationService({
    providers: options.providers ?? [new FakeProvider()],
    store,
    fetch: async () => imageResponse(),
    ...(options.config ? { config: options.config } : {}),
  });
  return { service, store };
}

describe("ImageGenerationService", () => {
  it("writes raw + meta v2 for text-to-image", async () => {
    const provider = new FakeProvider();
    const { service, store } = await makeService({ providers: [provider] });
    const image = await service.generateText({
      model: "fake-model",
      prompt: "一座雾中的修道院",
      aspectRatio: "1:1",
      seed: 7,
    });

    expect(provider.requests[0]).toMatchObject({ prompt: "一座雾中的修道院" });
    expect(image.meta).toMatchObject({
      schemaVersion: 2,
      provider: "fake-provider",
      model: "fake-model",
      modelRef: "fake/fake-model",
      source: "text2image",
      format: "png",
      aspectRatio: "1:1",
      resolution: "",
      predictionId: "prediction-1",
      sizeBytes: PNG_BYTES.length,
    });
    // 归一化参数是落帐的权威来源；平铺列只是常用视图。
    expect(image.meta.params).toEqual({ aspectRatio: "1:1", outputFormat: "png", seed: 7 });
    expect(await readFile(image.path)).toEqual(PNG_BYTES);
    expect(JSON.parse(await readFile(image.metaPath, "utf8"))).toMatchObject({
      filename: image.meta.filename,
      type: "image",
      params: { seed: 7 },
    });
    expect((await store.list())[0]?.filename).toBe(image.meta.filename);
  });

  it("returns bytes without touching the asset store", async () => {
    const { service, store } = await makeService();
    const result = await service.generateBytes({ model: "fake-model", prompt: "一张示意图" });

    expect(result.bytes).toEqual(PNG_BYTES);
    expect(result.meta.format).toBe("png");
    // 文件名仍由服务生成：调用方（CLI 的 --no-meta）可以拿它落到库目录。
    expect(result.meta.filename.endsWith(".png")).toBe(true);
    // 不写 raw、不写 meta：目录保持为空，list 也看不到它。
    expect(await readdir(store.dir)).toEqual([]);
    expect(await store.list()).toEqual([]);
  });

  it("marks edit requests and stores input references", async () => {
    const { service } = await makeService();
    const image = await service.edit({
      model: "fake-model",
      prompt: "改成水彩",
      inputImages: ["images/source.png"],
    });

    expect(image.meta.source).toBe("image_edit");
    expect(image.meta.inputImages).toEqual(["images/source.png"]);
    expect(JSON.stringify(image.meta)).not.toContain("data:image");
  });

  it("applies config preferences only where the model supports them", async () => {
    const withResolution = new FakeProvider({
      capabilities: { resolutions: ["1k", "2k"], defaultResolution: "1k" },
    });
    const withoutResolution = new FakeProvider({ id: "other", modelId: "no-res" });
    const { service } = await makeService({
      providers: [withResolution, withoutResolution],
      config: { defaultResolution: "2k", defaultOutputFormat: "png" },
    });

    const image = await service.generateText({ model: "fake-model", prompt: "x" });
    expect(image.meta.resolution).toBe("2k");
    expect(withResolution.requests[0]?.resolution).toBe("2k");

    const plain = await service.generateText({ model: "other/no-res", prompt: "x" });
    expect(plain.meta.resolution).toBe("");
    expect(withoutResolution.requests[0]?.resolution).toBeUndefined();
  });

  it("routes models across providers and rejects ambiguous ids", async () => {
    const first = new FakeProvider({ id: "alpha", modelId: "shared" });
    const second = new FakeProvider({ id: "beta", modelId: "shared" });
    const { service } = await makeService({ providers: [first, second] });

    await expect(service.generateText({ model: "shared", prompt: "x" })).rejects.toThrow(
      /多个 provider 下同名/,
    );
    await expect(service.generateText({ model: "gamma/shared", prompt: "x" })).rejects.toThrow(
      /不支持的模型/,
    );

    const image = await service.generateText({ model: "alpha/shared", prompt: "x" });
    expect(image.meta.provider).toBe("alpha");
    expect(first.requests).toHaveLength(1);
    expect(second.requests).toHaveLength(0);
  });

  it("rejects more input images than the model accepts", async () => {
    const provider = new FakeProvider({ capabilities: { maxInputImages: 1 } });
    const { service } = await makeService({ providers: [provider] });
    await expect(
      service.edit({ model: "fake-model", prompt: "x", inputImages: ["a.png", "b.png"] }),
    ).rejects.toMatchObject({ kind: "validation" });
    expect(provider.requests).toHaveLength(0);
  });

  it("propagates provider failures", async () => {
    const { service } = await makeService();
    await expect(
      service.generateText({ model: "fake-model", prompt: "bad prompt" }),
    ).rejects.toMatchObject({ kind: "model" });
  });

  it("isolates failures in batches and keeps input order", async () => {
    const { service } = await makeService();
    const results = await service.batch(
      [
        { model: "fake-model", prompt: "first" },
        { model: "fake-model", prompt: "bad second" },
        { model: "fake-model", prompt: "third" },
      ],
      { maxConcurrency: 1 },
    );

    expect(results).toHaveLength(3);
    expect(results.map((result) => result.index)).toEqual([0, 1, 2]);
    expect(results[0]?.ok).toBe(true);
    expect(results[1]?.ok).toBe(false);
    expect(results[2]?.ok).toBe(true);
    if (results[0]?.ok && results[2]?.ok) {
      expect(results[0].image.meta.filename).not.toBe(results[2].image.meta.filename);
    }
  });

  it("rejects invalid requests before calling the provider", async () => {
    const provider = new FakeProvider();
    const { service } = await makeService({ providers: [provider] });
    await expect(service.generate({ model: "fake-model", prompt: "   " })).rejects.toMatchObject({
      kind: "validation",
    });
    await expect(service.generateText({ model: "missing", prompt: "x" })).rejects.toMatchObject({
      kind: "validation",
    });
    expect(provider.requests).toHaveLength(0);
  });

  it("requires at least one provider", () => {
    expect(() => new ImageGenerationService({})).toThrow(/至少需要注册一个 provider/);
  });

  it("lists and reads stored assets", async () => {
    const { service } = await makeService();
    const image = await service.generateText({ model: "fake-model", prompt: "x" });
    expect((await service.listImages())[0]?.filename).toBe(image.meta.filename);
    expect((await service.readImage(image.meta.filename)).prompt).toBe("x");
  });

  it("checks every registered provider", async () => {
    const { service } = await makeService({
      providers: [new FakeProvider({ id: "alpha" }), new FakeProvider({ id: "beta" })],
    });
    expect(Object.keys(await service.checkConnections())).toEqual(["alpha", "beta"]);
  });
});
