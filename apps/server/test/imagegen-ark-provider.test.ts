import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ImageGenError } from "../src/imagegen/errors";
import { ArkProvider, createArkProvider } from "../src/imagegen/providers/ark";
import type { FetchLike } from "../src/imagegen/types";

type Call = { url: string; init: RequestInit | undefined };

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function successfulGeneration(urls: string[] = ["https://cdn.example/out.png"]): Response {
  return jsonResponse(
    {
      model: "doubao-seedream-5-5-261028",
      created: 1_797_585_859,
      data: urls.map((url) => ({
        url,
        size: "2048x2048",
        output_format: "png",
        background: "opaque",
      })),
      usage: {
        input_images: 0,
        generated_images: urls.length,
        output_tokens: 4096,
        total_tokens: 4096,
      },
    },
    200,
    { "x-request-id": "req-1" },
  );
}

function recordingFetch(respond: (call: Call, index: number) => Response): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      const call = { url, init };
      calls.push(call);
      return respond(call, calls.length - 1);
    },
  };
}

function bodyOf(call: Call | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init?.body)) as Record<string, unknown>;
}

const temporaryDirs: string[] = [];

async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ai-trpg-ark-"));
  temporaryDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("Ark provider model catalog", () => {
  it("exposes Seedream 5.5 and 4.0 with their capabilities", () => {
    const provider = new ArkProvider({ apiToken: "token" });
    const models = provider.listModels();
    expect(models.map((model) => model.id)).toEqual(["seedream-5-5", "seedream-4-0"]);
    expect(provider.supports("seedream-5-5")).toBe(true);
    expect(provider.supports("seedream-4-0")).toBe(true);
    expect(provider.supports("nano-banana")).toBe(false);

    const seedream = models[0];
    expect(seedream?.provider).toBe("ark");
    expect(seedream?.capabilities).toMatchObject({
      sources: ["text2image", "image_edit"],
      resolutions: ["1k", "1.5k", "2k"],
      defaultResolution: "1k",
      outputFormats: ["png", "jpg"],
      maxInputImages: 10,
      features: [],
    });
    expect(seedream?.capabilities.aspectRatios).toEqual(
      expect.arrayContaining(["match_input_image", "1:1", "16:9", "21:9"]),
    );

    const seedream4 = models[1];
    expect(seedream4?.capabilities).toMatchObject({
      sources: ["text2image", "image_edit"],
      resolutions: ["1k", "2k", "4k"],
      defaultResolution: "1k",
      outputFormats: ["jpg"],
      maxInputImages: 14,
    });
  });
});

describe("ArkProvider.generate", () => {
  it("posts text-to-image input with explicit pixel size from the official table", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    const result = await provider.generate({
      model: "seedream-5-5",
      prompt: "一座雾中的修道院",
      aspectRatio: "16:9",
      resolution: "1k",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://ark.cn-beijing.volces.com/api/v3/images/generations");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.headers).toMatchObject({
      Authorization: "Bearer token",
      "Content-Type": "application/json",
    });
    expect(bodyOf(calls[0])).toEqual({
      model: "doubao-seedream-5-5-261028",
      prompt: "一座雾中的修道院",
      size: "1424x800",
      output_format: "png",
      watermark: false,
      stream: false,
      response_format: "url",
    });

    expect(result.model).toBe("seedream-5-5");
    expect(result.modelRef).toBe("doubao-seedream-5-5-261028");
    expect(result.outputUrls).toEqual(["https://cdn.example/out.png"]);
    expect(result.predictionId).toBe("req-1");
    expect(result.params).toEqual({
      aspectRatio: "16:9",
      resolution: "1k",
      outputFormat: "png",
    });
    expect(result.metrics).toEqual({
      input_images: 0,
      generated_images: 1,
      output_tokens: 4096,
      total_tokens: 4096,
    });
  });

  it("defaults text-to-image to 1:1 and maps 2k tier", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    await provider.generate({ model: "seedream-5-5", prompt: "一只橘猫", resolution: "2k" });

    expect(bodyOf(calls[0]).size).toBe("2048x2048");
  });

  it("supports the 1.5k tier on Seedream 5.5 only", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    await provider.generate({
      model: "seedream-5-5",
      prompt: "雨后的石板街",
      aspectRatio: "16:9",
      resolution: "1.5k",
    });
    await provider.generate({
      model: "seedream-5-5",
      prompt: "改成黄昏色调",
      inputImages: ["https://cdn.example/in.png"],
      resolution: "1.5k",
    });

    expect(bodyOf(calls[0]).size).toBe("2048x1152");
    expect(bodyOf(calls[1]).size).toBe("1.5K");
    await expect(
      provider.generate({ model: "seedream-4-0", prompt: "测试", resolution: "1.5k" }),
    ).rejects.toThrow(/不支持分辨档位 1.5k（可用: 1k, 2k, 4k）/);
  });

  it("keeps the input aspect ratio in edit mode when no ratio is requested", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    const result = await provider.generate({
      model: "seedream-5-5",
      prompt: "把披风换成红色",
      inputImages: ["https://cdn.example/in.png"],
      resolution: "2k",
    });

    const body = bodyOf(calls[0]);
    expect(body.size).toBe("2K");
    expect(body.image).toBe("https://cdn.example/in.png");
    expect(result.params.aspectRatio).toBe("match_input_image");
  });

  it("inlines local input images as data URLs and accepts multiple references", async () => {
    const dir = await temporaryDir();
    const local = join(dir, "in.png");
    await writeFile(local, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    await provider.generate({
      model: "seedream-5-5",
      prompt: "把两张图融合",
      inputImages: [local, "https://cdn.example/second.png"],
      resolution: "1k",
      aspectRatio: "4:3",
    });

    const body = bodyOf(calls[0]);
    expect(body.size).toBe("1152x864");
    expect(body.image).toEqual([
      "data:image/png;base64,iVBORw==",
      "https://cdn.example/second.png",
    ]);
  });

  it("rejects invalid input images, unsupported fields and wrong formats locally", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });
    const base = { model: "seedream-5-5", prompt: "测试" } as const;

    await expect(provider.generate({ ...base, inputImages: ["nope.tiff"] })).rejects.toThrow(
      ImageGenError,
    );
    await expect(provider.generate({ ...base, resolution: "4k" })).rejects.toThrow(
      /不支持分辨档位 4k/,
    );
    await expect(provider.generate({ ...base, outputFormat: "webp" })).rejects.toThrow(
      /不支持输出格式 webp/,
    );
    await expect(provider.generate({ ...base, seed: 42 })).rejects.toThrow(/不支持 seed/);
    await expect(provider.generate({ ...base, steps: 20 })).rejects.toThrow(/不支持 steps/);
    await expect(provider.generate({ ...base, negativePrompt: "模糊" })).rejects.toThrow(
      /不支持 negativePrompt/,
    );
    await expect(provider.generate({ ...base, aspectRatio: "5:4" })).rejects.toThrow(
      /不支持宽高比 5:4/,
    );
    await expect(
      provider.generate({
        ...base,
        inputImages: Array.from({ length: 11 }, (_, index) => `https://cdn.example/${index}.png`),
      }),
    ).rejects.toThrow(/最多接受 10 张输入图片/);
    await expect(
      provider.generate({ ...base, providerOptions: { background: "transparent" } }),
    ).resolves.toMatchObject({ model: "seedream-5-5" });
    await expect(
      provider.generate({ ...base, providerOptions: { response_format: "b64_json" } }),
    ).rejects.toThrow(/保留字段: response_format/);
    await expect(provider.generate({ ...base, providerOptions: { steps: 10 } })).rejects.toThrow(
      /不支持 providerOptions.steps/,
    );

    // 只有成功的那一条真正打到上游。
    expect(calls).toHaveLength(1);
    expect(bodyOf(calls[0]).background).toBe("transparent");
  });

  it("passes explicit width and height through as size and validates pixel limits", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    const result = await provider.generate({
      model: "seedream-5-5",
      prompt: "宽幅海报",
      width: 2048,
      height: 1152,
    });

    expect(bodyOf(calls[0]).size).toBe("2048x1152");
    expect(result.params).toMatchObject({ width: 2048, height: 1152 });

    await expect(
      provider.generate({ model: "seedream-5-5", prompt: "太小", width: 512, height: 512 }),
    ).rejects.toThrow(/超出总像素范围/);
    await expect(
      provider.generate({ model: "seedream-5-5", prompt: "太扁", width: 9000, height: 103 }),
    ).rejects.toThrow(/宽高比超出允许范围/);
  });

  it("maps jpeg output and allows watermark override via providerOptions", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    const result = await provider.generate({
      model: "seedream-5-5",
      prompt: "赛博朋克街景",
      outputFormat: "jpg",
      providerOptions: { watermark: true },
    });

    const body = bodyOf(calls[0]);
    expect(body.output_format).toBe("jpeg");
    expect(body.watermark).toBe(true);
    expect(result.providerOptions).toEqual({ watermark: true });
    expect(result.params.outputFormat).toBe("jpg");
  });

  it("surfaces upstream error envelopes with retryable metadata", async () => {
    const limited = recordingFetch(() =>
      jsonResponse(
        {
          error: {
            code: "SetLimitExceeded",
            message: "reached the set usage limit",
            type: "TooManyRequests",
          },
        },
        429,
      ),
    );
    const provider = new ArkProvider({ apiToken: "token", fetch: limited.fetch });

    const error = await provider
      .generate({ model: "seedream-5-5", prompt: "测试" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ImageGenError);
    expect(error).toMatchObject({ kind: "api", statusCode: 429, retryable: true });
    expect((error as ImageGenError).message).toContain("SetLimitExceeded");

    const denied = recordingFetch(() =>
      jsonResponse({ error: { code: "AuthenticationError", message: "invalid key" } }, 401),
    );
    const unauthorized = new ArkProvider({ apiToken: "token", fetch: denied.fetch });
    await expect(
      unauthorized.generate({ model: "seedream-5-5", prompt: "测试" }),
    ).rejects.toMatchObject({ statusCode: 401, retryable: false });
  });

  it("fails clearly when upstream reports no image output", async () => {
    const { fetch } = recordingFetch(() =>
      jsonResponse({ model: "m", data: [], usage: { generated_images: 0 } }),
    );
    const provider = new ArkProvider({ apiToken: "token", fetch });

    await expect(
      provider.generate({ model: "seedream-5-5", prompt: "测试" }),
    ).rejects.toMatchObject({ kind: "model" });
  });

  it("maps timeouts and missing tokens to the shared error kinds", async () => {
    const timedOut: FetchLike = () => {
      const error = new Error("aborted");
      error.name = "TimeoutError";
      return Promise.reject(error);
    };
    const provider = new ArkProvider({ apiToken: "token", fetch: timedOut });
    await expect(
      provider.generate({ model: "seedream-5-5", prompt: "测试" }),
    ).rejects.toMatchObject({ kind: "timeout", retryable: true });

    const missing = createArkProvider({ apiToken: "", fetch: timedOut });
    await expect(missing.generate({ model: "seedream-5-5", prompt: "测试" })).rejects.toMatchObject(
      { kind: "config" },
    );
  });

  it("rejects unknown models", async () => {
    const provider = new ArkProvider({ apiToken: "token" });
    await expect(
      provider.generate({ model: "flux-schnell", prompt: "测试" }),
    ).rejects.toMatchObject({ kind: "validation" });
  });

  it("supports 4k on Seedream 4.0 and pins single-image generation", async () => {
    const { fetch, calls } = recordingFetch(() => successfulGeneration());
    const provider = new ArkProvider({ apiToken: "token", fetch });

    const result = await provider.generate({
      model: "seedream-4-0",
      prompt: "黑洞里冲出一辆复古列车",
      aspectRatio: "16:9",
      resolution: "4k",
    });

    const body = bodyOf(calls[0]);
    expect(body).toEqual({
      model: "doubao-seedream-4-0-20260415",
      prompt: "黑洞里冲出一辆复古列车",
      size: "5504x3040",
      watermark: false,
      stream: false,
      response_format: "url",
      sequential_image_generation: "disabled",
    });
    expect(result.params).toEqual({ aspectRatio: "16:9", resolution: "4k", outputFormat: "jpg" });

    // 4.0 不支持 output_format 入参，固定 jpeg；请求 png 在本地被拒。
    await expect(
      provider.generate({ model: "seedream-4-0", prompt: "测试", outputFormat: "png" }),
    ).rejects.toThrow(/不支持输出格式 png（可用: jpg）/);

    // 4.0 的输入图上限是 14 张；5.5 仍是 10 张。
    const urls = Array.from({ length: 14 }, (_, index) => `https://cdn.example/${index}.png`);
    await expect(
      provider.generate({ model: "seedream-4-0", prompt: "多图", inputImages: urls }),
    ).resolves.toMatchObject({ model: "seedream-4-0" });
    await expect(
      provider.generate({
        model: "seedream-4-0",
        prompt: "超限",
        inputImages: [...urls, "https://cdn.example/extra.png"],
      }),
    ).rejects.toThrow(/最多接受 14 张输入图片/);
  });
});

describe("ArkProvider.checkConnection", () => {
  it("probes the models endpoint", async () => {
    const { fetch, calls } = recordingFetch(() =>
      jsonResponse({ data: [{ id: "doubao-seedream-5-5-261028" }] }),
    );
    const provider = new ArkProvider({ apiToken: "token", fetch });

    const status = await provider.checkConnection();

    expect(calls[0]?.url).toBe("https://ark.cn-beijing.volces.com/api/v3/models");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(status).toMatchObject({ ok: true });
    expect(status.detail).toContain("可见模型 1 个");
  });

  it("honors an explicit base url", async () => {
    const { fetch, calls } = recordingFetch(() => jsonResponse({ data: [] }));
    const provider = new ArkProvider({
      apiToken: "token",
      baseUrl: "https://ark.example.com/api/v3/",
      fetch,
    });

    await provider.checkConnection();
    expect(calls[0]?.url).toBe("https://ark.example.com/api/v3/models");
  });
});
