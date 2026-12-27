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
  return new ImageGenerationService(DEFAULT_IMAGE_PROVIDERS, {
    ...options,
    config: options.config ?? readImagegenConfig(),
  });
}

/**
 * 全项目共用的默认图像服务：无状态，可并发复用。
 * 不读 env（模块加载早于 `.env`），需要环境配置时用 `createImageService()`。
 */
export const IMAGE_SERVICE = new ImageGenerationService(DEFAULT_IMAGE_PROVIDERS);
