/**
 * 图像生成服务：解析模型 → provider 预测 → 下载产物 → 写 raw + meta。
 *
 * 唯一的业务流程入口。服务内持有 provider 注册表，按模型 id 路由（`provider/id`
 * 形式可用于消歧），因此「同一套流程、多家供应商」在这里收口：调用方只给模型
 * 与语义参数，不关心谁实现。
 *
 * 默认值策略：请求显式值 > 配置（`config.ts`）> 目录里该模型的默认档。服务把
 * 决议后的请求交给 provider，provider 只负责字段映射，不猜默认值。
 *
 * 无状态，可并发复用。失败策略与 `llm` 层一致：传输层的预期内失败抛
 * `ImageGenError`（带 kind / retryable），批量入口再把单项失败隔离成结果。
 * 这里不碰数据库、不接游戏业务，也不提供 HTTP 路由。
 */

import { type Logger, silentLogger } from "../logging";
import {
  defaultImagesDir,
  downloadImage,
  ImageAssetStore,
  type ImageMeta,
  newImageFilename,
  normalizeImageFormat,
} from "./assets";
import {
  type BatchGenerateImagesOptions,
  batchGenerateImages,
  type ImageBatchResult,
} from "./batch";
import { DEFAULT_IMAGEGEN_CONFIG, type ImagegenConfig } from "./config";
import { ImageGenError } from "./errors";
import {
  type FetchLike,
  type ImageGenerationRequest,
  type ImageModelInfo,
  type ImageParamValue,
  type ImageProvider,
  imageGenerationRequestSchema,
  type ProviderStatus,
} from "./types";

export type GeneratedImage = {
  meta: ImageMeta;
  path: string;
  metaPath: string;
};

/** 只生成、不落资产库：字节交给调用方，不产生 raw 文件也不产生 meta。 */
export type GeneratedImageBytes = {
  meta: ImageMeta;
  bytes: Uint8Array;
};

export type TextToImageInput = Omit<ImageGenerationRequest, "inputImages">;

export type EditImageInput = ImageGenerationRequest & {
  inputImages: readonly [string, ...string[]];
};

export type ImageGenerationServiceOptions = {
  /** 单 provider 快捷方式；与 `providers` 二选一。 */
  provider?: ImageProvider;
  /** 多个 provider：模型 id 全局唯一，`provider/id` 可消歧。 */
  providers?: readonly ImageProvider[];
  /** 覆盖配置默认值；缺省读 `config.ts` 的代码默认值。 */
  config?: Partial<ImagegenConfig>;
  store?: ImageAssetStore;
  /** 测试注入点；只影响产物下载。 */
  fetch?: FetchLike;
  logger?: Logger;
  maxDownloadBytes?: number;
  downloadTimeoutMs?: number;
};

const QUALIFIER_SEPARATOR = "/";

type Route = {
  provider: ImageProvider;
  info: ImageModelInfo;
};

function stringParam(params: Readonly<Record<string, ImageParamValue>>, key: string): string {
  const value = params[key];
  return typeof value === "string" ? value : "";
}

export class ImageGenerationService {
  /** 首个 provider；多 provider 时仅作「默认/连通性检查」用途。 */
  readonly provider: ImageProvider;
  readonly providers: readonly ImageProvider[];
  readonly store: ImageAssetStore;

  private readonly config: ImagegenConfig;
  private readonly routes = new Map<string, Route>();
  private readonly ambiguous = new Map<string, readonly Route[]>();
  private readonly fetchImpl: FetchLike | undefined;
  private readonly logger: Logger;
  private readonly maxDownloadBytes: number | undefined;
  private readonly downloadTimeoutMs: number | undefined;

  constructor(options: ImageGenerationServiceOptions) {
    const providers = options.providers ?? (options.provider ? [options.provider] : []);
    if (providers.length === 0) {
      throw new ImageGenError("imagegen", "至少需要注册一个 provider", { kind: "config" });
    }
    this.providers = providers;
    this.provider = providers[0] as ImageProvider;

    const config = { ...DEFAULT_IMAGEGEN_CONFIG, ...options.config };
    this.config = config;
    this.logger = options.logger ?? silentLogger;
    this.store =
      options.store ?? new ImageAssetStore({ dir: defaultImagesDir(), logger: this.logger });
    this.fetchImpl = options.fetch;
    this.maxDownloadBytes = options.maxDownloadBytes;
    this.downloadTimeoutMs = options.downloadTimeoutMs;

    this.indexModels();
  }

  /** 模型 id 全局唯一；重复时保留 `provider/id` 写法并记为歧义。 */
  private indexModels(): void {
    const byId = new Map<string, Route[]>();
    for (const provider of this.providers) {
      for (const info of provider.listModels()) {
        const route: Route = { provider, info };
        this.routes.set(`${provider.id}${QUALIFIER_SEPARATOR}${info.id}`, route);
        const existing = byId.get(info.id) ?? [];
        byId.set(info.id, [...existing, route]);
      }
    }
    for (const [id, routes] of byId) {
      if (routes.length === 1) {
        this.routes.set(id, routes[0] as Route);
      } else {
        this.ambiguous.set(id, routes);
      }
    }
  }

  /** 解析模型：`id` 或 `provider/id`；找不到 / 有歧义时抛可读错误。 */
  resolveModel(model: string): ImageModelInfo {
    return this.route(model).info;
  }

  private route(model: string): Route {
    const direct = this.routes.get(model);
    if (direct) {
      return direct;
    }
    const candidates = this.ambiguous.get(model);
    if (candidates) {
      throw new ImageGenError(
        "imagegen",
        `模型 ${model} 在多个 provider 下同名，请用 provider/id 指定（可用: ` +
          `${candidates.map((route) => `${route.provider.id}/${route.info.id}`).join(", ")}）`,
        { kind: "validation" },
      );
    }
    throw new ImageGenError(
      "imagegen",
      `不支持的模型: ${model}（可用: ${this.listModels()
        .map((info) => info.id)
        .join(", ")}）`,
      { kind: "validation" },
    );
  }

  listModels(): readonly ImageModelInfo[] {
    return this.providers.flatMap((provider) => provider.listModels());
  }

  /** 默认 provider 的连通性；多 provider 时用 `checkConnections`。 */
  checkConnection(): Promise<ProviderStatus> {
    return this.provider.checkConnection();
  }

  /** 逐个 provider 检查连通性；任一失败即抛出，由调用方决定如何展示。 */
  async checkConnections(): Promise<Record<string, ProviderStatus>> {
    const statuses: Record<string, ProviderStatus> = {};
    for (const provider of this.providers) {
      statuses[provider.id] = await provider.checkConnection();
    }
    return statuses;
  }

  listImages(): ReturnType<ImageAssetStore["list"]> {
    return this.store.list();
  }

  readImage(filename: string): ReturnType<ImageAssetStore["readMeta"]> {
    return this.store.readMeta(filename);
  }

  /**
   * 把配置偏好落到请求上：只在该模型支持该档位时生效，否则回落到目录默认。
   * 覆盖了目录默认档时留一条 info 日志，避免「静默降档」。
   */
  private applyDefaults(
    input: ImageGenerationRequest,
    info: ImageModelInfo,
  ): ImageGenerationRequest {
    const { capabilities } = info;
    const next: ImageGenerationRequest = { ...input };

    if (next.resolution === undefined && capabilities.resolutions.length > 0) {
      const preferred = capabilities.resolutions.includes(this.config.defaultResolution)
        ? this.config.defaultResolution
        : (capabilities.defaultResolution ?? capabilities.resolutions[0]);
      if (
        preferred !== undefined &&
        capabilities.defaultResolution !== undefined &&
        preferred !== capabilities.defaultResolution
      ) {
        this.logger.info(
          `分辨率按配置偏好覆盖: model=${info.id} ` +
            `${capabilities.defaultResolution} → ${preferred}`,
        );
      }
      next.resolution = preferred;
    }

    if (next.outputFormat === undefined && capabilities.outputFormats.length > 0) {
      if (capabilities.outputFormats.includes(this.config.defaultOutputFormat)) {
        next.outputFormat = this.config.defaultOutputFormat;
      }
    }

    const imageCount = next.inputImages?.length ?? 0;
    if (imageCount > capabilities.maxInputImages) {
      throw new ImageGenError(
        "imagegen",
        capabilities.maxInputImages === 0
          ? `模型 ${info.id} 不支持图生图`
          : `模型 ${info.id} 最多接受 ${capabilities.maxInputImages} 张输入图片（收到 ${imageCount} 张）`,
        { kind: "validation" },
      );
    }

    return next;
  }

  /** 通用入口：带 inputImages 即图生图。 */
  async generate(request: ImageGenerationRequest): Promise<GeneratedImage> {
    const { meta, bytes } = await this.produce(request);
    const saved = await this.store.save(meta, bytes);

    this.logger.info(`图片资产已保存: ${saved.path} (${bytes.length} bytes, ${meta.format})`);
    return { meta, path: saved.path, metaPath: saved.metaPath };
  }

  /**
   * 只要字节：不写 raw、不写 meta，因此也不会出现在 `list` 里。
   * 用于「生成物不属于资产库」的场景（示意图、临时核对图），落盘策略留给调用方。
   */
  generateBytes(request: ImageGenerationRequest): Promise<GeneratedImageBytes> {
    return this.produce(request);
  }

  /** 预测 → 下载 → 组 meta；不做任何持久化。 */
  private async produce(request: ImageGenerationRequest): Promise<GeneratedImageBytes> {
    const parsed = imageGenerationRequestSchema.safeParse(request);
    if (!parsed.success) {
      throw new ImageGenError("imagegen", "生成请求校验失败", {
        kind: "validation",
        details: parsed.error.issues,
      });
    }
    const { provider, info } = this.route(parsed.data.model);
    const input = this.applyDefaults(parsed.data, info);
    const isEdit = (input.inputImages?.length ?? 0) > 0;

    this.logger.info(
      `开始生成图片: model=${input.model} provider=${provider.id} ` +
        `source=${isEdit ? "image_edit" : "text2image"} ` +
        `resolution=${input.resolution ?? "-"}`,
    );
    const generation = await provider.generate({ ...input, model: info.id }, {});
    const outputUrl = generation.outputUrls[0];
    if (!outputUrl) {
      throw new ImageGenError("imagegen", "provider 没有返回图片 URL", { kind: "model" });
    }

    const declaredFormat = normalizeImageFormat(stringParam(generation.params, "outputFormat"));
    const fallbackFormat = input.outputFormat ?? declaredFormat ?? "png";
    const downloaded = await downloadImage(outputUrl, {
      ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
      ...(this.maxDownloadBytes !== undefined ? { maxBytes: this.maxDownloadBytes } : {}),
      ...(this.downloadTimeoutMs !== undefined ? { timeoutMs: this.downloadTimeoutMs } : {}),
      fallbackFormat,
    });

    const filename = newImageFilename(downloaded.format);
    const meta: ImageMeta = {
      schemaVersion: 2,
      type: "image",
      filename,
      provider: provider.id,
      model: generation.model,
      modelRef: generation.modelRef,
      source: isEdit ? "image_edit" : "text2image",
      prompt: input.prompt,
      aspectRatio: stringParam(generation.params, "aspectRatio"),
      resolution: stringParam(generation.params, "resolution"),
      format: downloaded.format,
      inputImages: [...(input.inputImages ?? [])],
      params: { ...generation.params },
      providerOptions: { ...generation.providerOptions },
      sizeBytes: downloaded.bytes.length,
      predictionId: generation.predictionId,
      elapsedMs: generation.elapsedMs,
      createdAt: new Date().toISOString(),
    };
    return { meta, bytes: downloaded.bytes };
  }

  generateText(input: TextToImageInput): Promise<GeneratedImage> {
    return this.generate({ ...input, inputImages: undefined });
  }

  async edit(input: EditImageInput): Promise<GeneratedImage> {
    if (input.inputImages.length === 0) {
      throw new ImageGenError("imagegen", "图生图至少需要一张输入图片", {
        kind: "validation",
      });
    }
    return this.generate(input);
  }

  batch(
    requests: readonly ImageGenerationRequest[],
    options: BatchGenerateImagesOptions = {},
  ): Promise<ImageBatchResult[]> {
    return batchGenerateImages(this, requests, {
      maxConcurrency: this.config.batchConcurrency,
      ...options,
    });
  }
}
