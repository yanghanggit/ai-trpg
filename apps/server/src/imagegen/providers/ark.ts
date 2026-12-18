/**
 * 火山方舟（Volcengine Ark）图像 provider 适配器（Doubao-Seedream）。
 *
 * 厂商名、模型 ref、接口路径与鉴权 header 只允许出现在本层。
 * 协议：同步 `POST /images/generations`，无预测轮询；输入图接受 URL 或 data URL；
 * 分辨率与宽高比合并为一个 `size`（档位字面量或 `宽x高`）。
 */

import { readFile } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";
import { type Logger, silentLogger } from "../../logging";
import { findRepoRoot } from "../../paths";
import { ImageGenError } from "../errors";
import {
  type FetchLike,
  type ImageGenerationRequest,
  type ImageModelFeature,
  type ImageModelInfo,
  type ImageOutputFormat,
  type ImageParamValue,
  type ImageProvider,
  type ImageResolution,
  type ImageSource,
  imageGenerationRequestSchema,
  type ProviderGeneration,
  type ProviderStatus,
} from "../types";

export const PROVIDER_ID = "ark";
export const API_TOKEN_ENV = "ARK_API_KEY";
/** 覆盖 API 基地址（含 `/api/v3`）。 */
export const BASE_URL_ENV = "ARK_BASE_URL";

const DEFAULT_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
const DEFAULT_TIMEOUT_MS = 180_000;
const CONNECT_TIMEOUT_MS = 15_000;
/** 上游单张输入图上限；本地图以 data URL 内联，无上传通道。 */
const MAX_INPUT_FILE_BYTES = 30 * 1024 * 1024;

/** 归一化档位 → 上游 wire 字面量。 */
const RESOLUTION_WIRE: Readonly<Record<ImageResolution, string>> = {
  "1k": "1K",
  "1.5k": "1.5K",
  "2k": "2K",
  "4k": "4K",
};

/** 上游格式白名单只有 png / jpeg。 */
const OUTPUT_FORMAT_WIRE: Readonly<Record<ImageOutputFormat, string>> = {
  png: "png",
  jpg: "jpeg",
  webp: "webp",
};

const INPUT_MIME: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

/** 语义字段与协议必需字段，禁止经 `providerOptions` 覆盖。 */
const RESERVED_INPUT_KEYS = new Set([
  "model",
  "prompt",
  "image",
  "size",
  "output_format",
  "response_format",
  "stream",
]);

type ModelSpec = {
  id: string;
  label: string;
  /** 上游模型 ID（带日期后缀，滚动升级时改这里）。 */
  ref: string;
  sources: readonly ImageSource[];
  aspectRatios: readonly string[];
  defaultTextAspectRatio: string;
  defaultEditAspectRatio: string;
  resolutions: readonly ImageResolution[];
  defaultResolution: ImageResolution;
  outputFormats: readonly ImageOutputFormat[];
  defaultOutputFormat: ImageOutputFormat;
  /** 不填表示该模型不接受格式入参（4.0 固定 jpeg）。 */
  outputFormatKey?: string;
  maxInputImages: number;
  /** 档位 × 宽高比 → 上游 `size` 的像素参考值。 */
  sizeTable: Readonly<Partial<Record<ImageResolution, Readonly<Record<string, string>>>>>;
  /** 显式 `宽x高` 的合法区间。 */
  pixelLimits: {
    minPixels: number;
    maxPixels: number;
    minAspect: number;
    maxAspect: number;
  };
  /** `providerOptions` 白名单。 */
  extraInputs: readonly string[];
  fixedInputs: Readonly<Record<string, string | number | boolean>>;
};

const PRIMARY_ASPECT_RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"] as const;

/** 官方文档像素参考表：1K / 1.5K / 2K。 */
const SEEDREAM_5_5_SIZES = {
  "1k": {
    "1:1": "1024x1024",
    "4:3": "1152x864",
    "3:4": "864x1152",
    "16:9": "1424x800",
    "9:16": "800x1424",
    "3:2": "1248x832",
    "2:3": "832x1248",
    "21:9": "1568x672",
  },
  "1.5k": {
    "1:1": "1536x1536",
    "4:3": "1792x1344",
    "3:4": "1344x1792",
    "16:9": "2048x1152",
    "9:16": "1152x2048",
    "3:2": "1872x1248",
    "2:3": "1248x1872",
    "21:9": "2352x1008",
  },
  "2k": {
    "1:1": "2048x2048",
    "4:3": "2368x1776",
    "3:4": "1776x2368",
    "16:9": "2816x1584",
    "9:16": "1584x2816",
    "3:2": "2496x1664",
    "2:3": "1664x2496",
    "21:9": "3136x1344",
  },
} as const;

/** 官方文档像素参考表：1K / 2K / 4K。 */
const SEEDREAM_4_0_SIZES = {
  "1k": {
    "1:1": "1024x1024",
    "4:3": "1152x864",
    "3:4": "864x1152",
    "16:9": "1280x720",
    "9:16": "720x1280",
    "3:2": "1248x832",
    "2:3": "832x1248",
    "21:9": "1512x648",
  },
  "2k": {
    "1:1": "2048x2048",
    "4:3": "2304x1728",
    "3:4": "1728x2304",
    "16:9": "2848x1600",
    "9:16": "1600x2848",
    "3:2": "2496x1664",
    "2:3": "1664x2496",
    "21:9": "3136x1344",
  },
  "4k": {
    "1:1": "4096x4096",
    "4:3": "4704x3520",
    "3:4": "3520x4704",
    "16:9": "5504x3040",
    "9:16": "3040x5504",
    "3:2": "4992x3328",
    "2:3": "3328x4992",
    "21:9": "6240x2656",
  },
} as const;

/** 模型目录：平级条目，差异只体现为能力与字段映射。 */
const MODELS: readonly ModelSpec[] = [
  {
    // 默认档对齐仓库配置 1k（上游默认 2K）。
    id: "seedream-5-5",
    label: "Doubao Seedream 5.5",
    ref: "doubao-seedream-5-5-261028",
    sources: ["text2image", "image_edit"],
    aspectRatios: ["match_input_image", ...PRIMARY_ASPECT_RATIOS],
    defaultTextAspectRatio: "1:1",
    defaultEditAspectRatio: "match_input_image",
    resolutions: ["1k", "1.5k", "2k"],
    defaultResolution: "1k",
    outputFormats: ["png", "jpg"],
    defaultOutputFormat: "png",
    outputFormatKey: "output_format",
    maxInputImages: 10,
    sizeTable: SEEDREAM_5_5_SIZES,
    pixelLimits: {
      minPixels: 1280 * 720,
      maxPixels: 2880 * 2880,
      minAspect: 1 / 16,
      maxAspect: 16,
    },
    extraInputs: ["watermark", "background", "safety_identifier"],
    // 上游默认带「AI 生成」水印，可能按组图返回；本项目固定单图、无水印。
    fixedInputs: { watermark: false, stream: false, response_format: "url" },
  },
  {
    id: "seedream-4-0",
    label: "Doubao Seedream 4.0",
    ref: "doubao-seedream-4-0-20260415",
    sources: ["text2image", "image_edit"],
    aspectRatios: ["match_input_image", ...PRIMARY_ASPECT_RATIOS],
    defaultTextAspectRatio: "1:1",
    defaultEditAspectRatio: "match_input_image",
    resolutions: ["1k", "2k", "4k"],
    defaultResolution: "1k",
    // 4.0 不接受 `output_format` 入参。
    outputFormats: ["jpg"],
    defaultOutputFormat: "jpg",
    maxInputImages: 14,
    sizeTable: SEEDREAM_4_0_SIZES,
    pixelLimits: {
      minPixels: 1280 * 720,
      maxPixels: 4096 * 4096,
      minAspect: 1 / 16,
      maxAspect: 16,
    },
    extraInputs: ["watermark"],
    // 不关组图时会按 `auto` 返回多张。
    fixedInputs: {
      watermark: false,
      stream: false,
      response_format: "url",
      sequential_image_generation: "disabled",
    },
  },
];

const MODELS_BY_ID = new Map(MODELS.map((model) => [model.id, model]));

/** 目录自检：越界的默认值或缺失的尺寸表在这里抛配置错误。 */
function validateSpecs(): void {
  for (const spec of MODELS) {
    if (!spec.resolutions.includes(spec.defaultResolution)) {
      throw new ImageGenError(
        "provider",
        `模型目录配置错误: ${spec.id} 的默认档 ${spec.defaultResolution} 不在 resolutions 里`,
        "config",
      );
    }
    if (!spec.aspectRatios.includes(spec.defaultTextAspectRatio)) {
      throw new ImageGenError(
        "provider",
        `模型目录配置错误: ${spec.id} 的默认文生图比例不在 aspectRatios 里`,
        "config",
      );
    }
    if (!spec.aspectRatios.includes(spec.defaultEditAspectRatio)) {
      throw new ImageGenError(
        "provider",
        `模型目录配置错误: ${spec.id} 的默认图生图比例不在 aspectRatios 里`,
        "config",
      );
    }
    if (!spec.outputFormats.includes(spec.defaultOutputFormat)) {
      throw new ImageGenError(
        "provider",
        `模型目录配置错误: ${spec.id} 的默认输出格式 ${spec.defaultOutputFormat} 不在 outputFormats 里`,
        "config",
      );
    }
    for (const tier of spec.resolutions) {
      const table = spec.sizeTable[tier];
      if (!table) {
        throw new ImageGenError(
          "provider",
          `模型目录配置错误: ${spec.id} 的档位 ${tier} 缺少像素参考表`,
          "config",
        );
      }
      for (const ratio of spec.aspectRatios) {
        if (ratio !== "match_input_image" && !table[ratio]) {
          throw new ImageGenError(
            "provider",
            `模型目录配置错误: ${spec.id} 的档位 ${tier} 缺少宽高比 ${ratio} 的尺寸`,
            "config",
          );
        }
      }
    }
  }
}

validateSpecs();

function getSpec(modelId: string): ModelSpec {
  const spec = MODELS_BY_ID.get(modelId);
  if (!spec) {
    throw new ImageGenError(
      "provider",
      `不支持的模型: ${modelId}（可用: ${MODELS.map((model) => model.id).join(", ")}）`,
      "validation",
    );
  }
  return spec;
}

function modelInfo(spec: ModelSpec): ImageModelInfo {
  const features: readonly ImageModelFeature[] = [];
  return {
    id: spec.id,
    label: spec.label,
    provider: PROVIDER_ID,
    capabilities: {
      sources: spec.sources,
      aspectRatios: spec.aspectRatios,
      resolutions: spec.resolutions,
      defaultResolution: spec.defaultResolution,
      outputFormats: spec.outputFormats,
      maxInputImages: spec.maxInputImages,
      features,
    },
  };
}

function nearestAspectRatio(
  width: number,
  height: number,
  ratios: readonly string[],
): string | undefined {
  const candidates = ratios
    .filter((ratio) => ratio !== "match_input_image")
    .map((ratio) => {
      const [w = 0, h = 0] = ratio.split(":").map(Number);
      return { ratio, value: w / h };
    })
    .filter((candidate) => Number.isFinite(candidate.value) && candidate.value > 0);
  if (candidates.length === 0) {
    return undefined;
  }
  const target = width / height;
  return candidates.reduce((best, candidate) =>
    Math.abs(candidate.value - target) < Math.abs(best.value - target) ? candidate : best,
  ).ratio;
}

function resolveAspectRatio(
  spec: ModelSpec,
  request: ImageGenerationRequest,
  isEdit: boolean,
): string {
  const allowed = spec.aspectRatios.filter((ratio) => isEdit || ratio !== "match_input_image");

  const requested =
    request.aspectRatio ??
    (request.width !== undefined && request.height !== undefined
      ? nearestAspectRatio(request.width, request.height, allowed)
      : undefined);
  const fallback = isEdit ? spec.defaultEditAspectRatio : spec.defaultTextAspectRatio;
  const ratio = requested ?? fallback;

  if (!allowed.includes(ratio)) {
    throw new ImageGenError(
      "provider",
      `模型 ${spec.id} 不支持宽高比 ${ratio}（可用: ${allowed.join(", ")}）`,
      "validation",
    );
  }
  return ratio;
}

function resolveResolution(
  spec: ModelSpec,
  request: ImageGenerationRequest,
): ImageResolution | undefined {
  if (request.resolution === undefined) {
    return undefined;
  }
  if (!spec.resolutions.includes(request.resolution)) {
    throw new ImageGenError(
      "provider",
      `模型 ${spec.id} 不支持分辨档位 ${request.resolution}（可用: ${spec.resolutions.join(", ")}）`,
      "validation",
    );
  }
  return request.resolution;
}

function absoluteInputPath(reference: string): string {
  if (isAbsolute(reference)) {
    return reference;
  }
  return resolve(findRepoRoot(), reference);
}

/** URL / data URL 原样透传；本地图读成 data URL 内联。 */
async function inputReferenceToUrl(reference: string): Promise<string> {
  if (/^https?:\/\//i.test(reference) || reference.startsWith("data:")) {
    return reference;
  }
  const path = absoluteInputPath(reference);
  const mime = INPUT_MIME[extname(path).toLowerCase()];
  if (!mime) {
    throw new ImageGenError("provider", `不支持的输入图片格式: ${reference}`, "validation");
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw new ImageGenError("provider", `无法读取输入图片: ${path}`, "validation", {
      cause: error,
    });
  }
  if (bytes.length > MAX_INPUT_FILE_BYTES) {
    throw new ImageGenError(
      "provider",
      `输入图片过大: ${path}（${bytes.length} 字节，上限 ${MAX_INPUT_FILE_BYTES}）`,
      "validation",
    );
  }
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

type BuiltInput = {
  wireBody: Record<string, unknown>;
  /** 归一化生效参数（写进 meta）。 */
  params: Record<string, ImageParamValue>;
  /** 厂商私有开关（白名单通过后原样下发）。 */
  providerOptions: Record<string, ImageParamValue>;
};

function explicitSizeOf(spec: ModelSpec, width: number, height: number): string {
  const pixels = width * height;
  const aspect = width / height;
  const { minPixels, maxPixels, minAspect, maxAspect } = spec.pixelLimits;
  if (pixels < minPixels || pixels > maxPixels) {
    throw new ImageGenError(
      "provider",
      `模型 ${spec.id} 的尺寸 ${width}x${height} 超出总像素范围（${minPixels}–${maxPixels}）`,
      "validation",
    );
  }
  if (aspect < minAspect || aspect > maxAspect) {
    throw new ImageGenError(
      "provider",
      `模型 ${spec.id} 的尺寸 ${width}x${height} 宽高比超出允许范围（${minAspect}–${maxAspect}）`,
      "validation",
    );
  }
  return `${width}x${height}`;
}

async function buildModelInput(
  spec: ModelSpec,
  request: ImageGenerationRequest,
): Promise<BuiltInput> {
  const isEdit = (request.inputImages?.length ?? 0) > 0;
  if (isEdit && !spec.sources.includes("image_edit")) {
    throw new ImageGenError("provider", `模型 ${spec.id} 不支持图生图`, "validation");
  }
  if (request.negativePrompt !== undefined && request.negativePrompt !== "") {
    throw new ImageGenError("provider", `模型 ${spec.id} 不支持 negativePrompt`, "validation");
  }
  if (request.steps !== undefined) {
    throw new ImageGenError("provider", `模型 ${spec.id} 不支持 steps`, "validation");
  }
  if (request.guidance !== undefined) {
    throw new ImageGenError("provider", `模型 ${spec.id} 不支持 guidance`, "validation");
  }
  if (request.seed !== undefined) {
    throw new ImageGenError("provider", `模型 ${spec.id} 不支持 seed`, "validation");
  }

  const body: Record<string, unknown> = { model: spec.ref, prompt: request.prompt };
  const params: Record<string, ImageParamValue> = {};

  const aspectRatio = resolveAspectRatio(spec, request, isEdit);
  params.aspectRatio = aspectRatio;

  const resolution = resolveResolution(spec, request);
  if (resolution !== undefined) {
    params.resolution = resolution;
  }

  if (request.width !== undefined && request.height !== undefined) {
    body.size = explicitSizeOf(spec, request.width, request.height);
    params.width = request.width;
    params.height = request.height;
  } else if (resolution !== undefined) {
    if (aspectRatio === "match_input_image") {
      // 只给档位，让模型沿用输入图宽高比。
      body.size = RESOLUTION_WIRE[resolution];
    } else {
      const size = spec.sizeTable[resolution]?.[aspectRatio];
      if (!size) {
        throw new ImageGenError(
          "provider",
          `模型 ${spec.id} 的档位 ${resolution} 不支持宽高比 ${aspectRatio}`,
          "validation",
        );
      }
      body.size = size;
    }
  }

  const outputFormat = request.outputFormat ?? spec.defaultOutputFormat;
  if (!spec.outputFormats.includes(outputFormat)) {
    throw new ImageGenError(
      "provider",
      `模型 ${spec.id} 不支持输出格式 ${outputFormat}（可用: ${spec.outputFormats.join(", ")}）`,
      "validation",
    );
  }
  if (spec.outputFormatKey) {
    body[spec.outputFormatKey] = OUTPUT_FORMAT_WIRE[outputFormat];
  }
  params.outputFormat = outputFormat;

  const extraInputs = new Set(spec.extraInputs);
  const providerOptions: Record<string, ImageParamValue> = {};
  for (const [key, value] of Object.entries(request.providerOptions ?? {})) {
    if (RESERVED_INPUT_KEYS.has(key)) {
      throw new ImageGenError("provider", `providerOptions 不能覆盖保留字段: ${key}`, "validation");
    }
    if (!extraInputs.has(key)) {
      throw new ImageGenError(
        "provider",
        `模型 ${spec.id} 不支持 providerOptions.${key}（可用: ${spec.extraInputs.join(", ")}）`,
        "validation",
      );
    }
    body[key] = value;
    providerOptions[key] = value;
  }

  for (const [key, value] of Object.entries(spec.fixedInputs)) {
    body[key] ??= value;
  }

  const images = request.inputImages ?? [];
  if (images.length > 0) {
    if (images.length > spec.maxInputImages) {
      throw new ImageGenError(
        "provider",
        `模型 ${spec.id} 最多接受 ${spec.maxInputImages} 张输入图片`,
        "validation",
      );
    }
    const urls = await Promise.all(images.map((reference) => inputReferenceToUrl(reference)));
    body.image = urls.length === 1 ? urls[0] : urls;
  }

  return { wireBody: body, params, providerOptions };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function errorDetail(body: unknown, fallback: string): string {
  if (isRecord(body) && isRecord(body.error)) {
    const code = asString(body.error.code);
    const message = asString(body.error.message);
    const joined = [code, message].filter(Boolean).join(": ");
    if (joined) {
      return joined;
    }
  }
  return fallback;
}

function numericMetrics(value: unknown): Record<string, number> {
  if (!isRecord(value)) {
    return {};
  }
  const metrics: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      metrics[key] = raw;
    }
  }
  return metrics;
}

type ParsedImageResponse = {
  urls: string[];
  usage: Record<string, number>;
  model: string | undefined;
  created: number | undefined;
};

function parseImageResponse(body: unknown, specRef: string): ParsedImageResponse {
  if (!isRecord(body)) {
    throw new ImageGenError("provider", "图像生成响应不是对象", "api");
  }
  if (body.error !== undefined && body.error !== null) {
    throw new ImageGenError(
      "provider",
      `图像生成失败: ${errorDetail(body, JSON.stringify(body.error))}`,
      "model",
      { details: body.error },
    );
  }
  const entries = Array.isArray(body.data) ? body.data : [];
  const urls: string[] = [];
  const entryErrors: string[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) {
      continue;
    }
    const url = asString(entry.url);
    if (url) {
      urls.push(url);
      continue;
    }
    if (entry.b64_json !== undefined) {
      throw new ImageGenError(
        "provider",
        "上游返回 b64_json，本项目固定 response_format=url，请检查请求参数",
        "api",
      );
    }
    const entryError = isRecord(entry.error) ? asString(entry.error.message) : undefined;
    if (entryError) {
      entryErrors.push(entryError);
    }
  }
  if (urls.length === 0) {
    throw new ImageGenError(
      "provider",
      `图像生成成功但没有图片输出${entryErrors.length > 0 ? `: ${entryErrors.join("; ")}` : ""}`,
      "model",
      { details: { ref: specRef, entries } },
    );
  }
  return {
    urls,
    usage: numericMetrics(body.usage),
    model: asString(body.model),
    created: typeof body.created === "number" ? body.created : undefined,
  };
}

export type ArkProviderOptions = {
  /** 默认读 `ARK_API_KEY`；显式传入时优先。 */
  apiToken?: string;
  /** 默认读 `ARK_BASE_URL`，否则北京地域官方地址。 */
  baseUrl?: string;
  /** 单次生成总时限。 */
  timeoutMs?: number;
  fetch?: FetchLike;
  logger?: Logger;
};

export class ArkProvider implements ImageProvider {
  readonly id = PROVIDER_ID;

  private readonly apiToken: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly logger: Logger;

  constructor(options: ArkProviderOptions = {}) {
    this.apiToken = options.apiToken;
    this.baseUrl = (options.baseUrl ?? process.env[BASE_URL_ENV] ?? DEFAULT_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.logger = options.logger ?? silentLogger;

    if (this.timeoutMs <= 0) {
      throw new RangeError("timeoutMs 必须为正数");
    }
  }

  listModels(): readonly ImageModelInfo[] {
    return MODELS.map(modelInfo);
  }

  supports(model: string): boolean {
    return MODELS_BY_ID.has(model);
  }

  private getApiToken(): string {
    const token = this.apiToken ?? process.env[API_TOKEN_ENV];
    if (!token || token.trim().length === 0) {
      throw new ImageGenError("provider", `${API_TOKEN_ENV} 未配置`, "config");
    }
    return token;
  }

  private headers(contentType = false): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.getApiToken()}`,
      Accept: "application/json",
    };
    if (contentType) {
      headers["Content-Type"] = "application/json";
    }
    return headers;
  }

  private async readJson(response: Response, label: string): Promise<unknown> {
    const text = await response.text().catch(() => "");
    if (!response.ok) {
      let detail = text;
      try {
        detail = errorDetail(JSON.parse(text), text);
      } catch {
        // 非 JSON 错误体保留原文。
      }
      throw new ImageGenError(
        label,
        `HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
        "api",
        { statusCode: response.status, details: text.slice(0, 2_000) },
      );
    }
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new ImageGenError(label, "响应不是合法 JSON", "api", {
        statusCode: response.status,
        cause: error,
        details: text.slice(0, 2_000),
      });
    }
  }

  async checkConnection(): Promise<ProviderStatus> {
    const startedAt = performance.now();
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/models`, {
        method: "GET",
        headers: this.headers(),
        signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ImageGenError("provider", `连接失败: ${String(error)}`, "connection", {
        cause: error,
      });
    }
    const body = await this.readJson(response, "provider");
    const listed = isRecord(body) && Array.isArray(body.data) ? body.data.length : undefined;
    return {
      ok: true,
      latencyMs: performance.now() - startedAt,
      detail: `HTTP ${response.status}${listed === undefined ? "" : `（可见模型 ${listed} 个）`}`,
    };
  }

  async generate(
    request: ImageGenerationRequest,
    options: { signal?: AbortSignal } = {},
  ): Promise<ProviderGeneration> {
    const parsed = imageGenerationRequestSchema.safeParse(request);
    if (!parsed.success) {
      throw new ImageGenError("provider", "生成请求校验失败", "validation", {
        details: parsed.error.issues,
      });
    }
    const spec = getSpec(parsed.data.model);
    const startedAt = performance.now();
    const { wireBody, params, providerOptions } = await buildModelInput(spec, parsed.data);

    const endpoint = `${this.baseUrl}/images/generations`;
    this.logger.debug(`提交图像生成: model=${spec.id} endpoint=${endpoint}`);
    // 鉴权缺失属配置错误，需在 fetch 的 try 之外解析。
    const headers = this.headers(true);

    let response: Response;
    try {
      response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(wireBody),
        signal: options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(this.timeoutMs)])
          : AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      const kind = name === "TimeoutError" || name === "AbortError" ? "timeout" : "connection";
      throw new ImageGenError("provider", `提交图像生成失败: ${String(error)}`, kind, {
        cause: error,
      });
    }

    const requestId = response.headers.get("x-request-id") ?? "";
    const result = parseImageResponse(await this.readJson(response, "provider"), spec.ref);
    this.logger.info(
      `图像生成完成: model=${spec.id} outputs=${result.urls.length} ` +
        `elapsed=${(performance.now() - startedAt).toFixed(0)}ms`,
    );

    return {
      predictionId: requestId,
      model: spec.id,
      modelRef: spec.ref,
      outputUrls: result.urls,
      params,
      providerOptions,
      logs: "",
      metrics: result.usage,
      elapsedMs: performance.now() - startedAt,
    };
  }
}

export function createArkProvider(options: ArkProviderOptions = {}): ArkProvider {
  return new ArkProvider(options);
}
