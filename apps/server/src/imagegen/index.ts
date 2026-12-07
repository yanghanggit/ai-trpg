/**
 * 图像生成基建入口（provider 无关）。
 *
 * 分层（由上到下）：
 *
 * 1. 语义化入口：`generate` / `generateText` / `edit`（挂在默认服务上）；
 *    需要「只要字节、不进资产库」时用 `generateBytes`（生成物不属于资产库）。
 * 2. 服务层：`ImageGenerationService`（模型路由 → 预测 → 下载 → raw + meta）；
 * 3. 配置：`config.ts`（默认模型 / 默认档位 / 批量并发，env 可覆盖）；
 * 4. 批量引擎：`batchGenerateImages`（并发上限、失败隔离、等长同序）；
 * 5. 资产层：`ImageAssetStore` / `downloadImage` / meta schema v2；
 * 6. provider：`providers/` 下的厂商适配器，领域层只依赖 `ImageProvider` 接口。
 *
 * 模型是平级的：一行一个条目，差异只体现为能力声明与字段映射，没有版本链。
 * 独立 CLI 见 `apps/server/scripts/image.ts`；本模块不提供 HTTP 路由，也不接游戏业务。
 */

export {
  type DownloadedImage,
  defaultImagesDir,
  detectImageFormat,
  downloadImage,
  IMAGE_FORMATS,
  IMAGE_META_SCHEMA_VERSION,
  IMAGE_META_SUFFIX,
  ImageAssetStore,
  type ImageMeta,
  imageFormatFromContentType,
  imageFormatFromUrl,
  imageMetaSchema,
  isImageSource,
  newImageFilename,
  normalizeImageFormat,
  type SavedImageAsset,
} from "./assets";
export {
  type BatchGenerateImagesOptions,
  batchGenerateImages,
  type ImageBatchFailure,
  type ImageBatchResult,
  type ImageBatchSuccess,
} from "./batch";
export {
  DEFAULT_IMAGEGEN_CONFIG,
  type ImagegenConfig,
  imagegenConfigSchema,
  imagegenEnvKeys,
  readImagegenConfig,
} from "./config";
export { ImageGenError, type ImageGenErrorKind, type ImageGenErrorOptions } from "./errors";
export {
  createImageProvider,
  createImageProviders,
  DEFAULT_IMAGE_PROVIDERS,
  IMAGE_PROVIDER_ID,
} from "./providers";
export {
  type EditImageInput,
  type GeneratedImage,
  type GeneratedImageBytes,
  ImageGenerationService,
  type ImageGenerationServiceOptions,
  type TextToImageInput,
} from "./service";
export {
  type FetchLike,
  type ImageGenerationRequest,
  type ImageModelCapabilities,
  type ImageModelFeature,
  type ImageModelInfo,
  type ImageOutputFormat,
  type ImageParamValue,
  type ImageProvider,
  type ImageResolution,
  type ImageSource,
  imageGenerationRequestSchema,
  imageModelFeatureSchema,
  imageOutputFormatSchema,
  imageResolutionSchema,
  imageSourceSchema,
  type ProviderGeneration,
  type ProviderStatus,
} from "./types";

import { readImagegenConfig } from "./config";
import { DEFAULT_IMAGE_PROVIDERS } from "./providers";
import { ImageGenerationService, type ImageGenerationServiceOptions } from "./service";

/**
 * 按当前环境构造服务：配置在调用时读取，因此 `dotenv` 先加载也来得及。
 * 需要固定配置（测试 / 多实例）时传 `config` 覆盖。
 */
export function createImageService(
  options: ImageGenerationServiceOptions = {},
): ImageGenerationService {
  return new ImageGenerationService({
    providers: options.providers ?? DEFAULT_IMAGE_PROVIDERS,
    ...options,
    config: options.config ?? readImagegenConfig(),
  });
}

/**
 * 全项目共用的默认图像服务：无状态，可并发复用。
 * 不读 env（模块加载早于 `.env`），需要环境配置时用 `createImageService()`。
 */
export const IMAGE_SERVICE = new ImageGenerationService({
  providers: DEFAULT_IMAGE_PROVIDERS,
});
