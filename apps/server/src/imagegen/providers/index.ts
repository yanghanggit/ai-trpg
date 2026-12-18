/**
 * provider 注册表。
 *
 * 领域层只从这里拿默认 provider 集合，不直接依赖任何厂商文件；新增 provider 时
 * 在这里显式注册，保持「显式覆盖隐式默认」的约定。模型 id 由各 provider 声明，
 * 服务层负责「模型 → provider」路由。
 */

export {
  API_TOKEN_ENV,
  createReplicateProvider as createImageProvider,
  PROVIDER_ID as IMAGE_PROVIDER_ID,
  ReplicateProvider as HostedImageProvider,
} from "./replicate";

import type { ImageProvider } from "../types";
import { createArkProvider } from "./ark";
import { createReplicateProvider } from "./replicate";

/** 按当前代码支持情况构建全部 provider；新增供应商在这里追加一项。 */
export function createImageProviders(): readonly [ImageProvider, ...ImageProvider[]] {
  return [createReplicateProvider(), createArkProvider()];
}

/** 全项目共用的默认 provider 集合：无状态，可并发复用。 */
export const DEFAULT_IMAGE_PROVIDERS: readonly [ImageProvider, ...ImageProvider[]] =
  createImageProviders();
