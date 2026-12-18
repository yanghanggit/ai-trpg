/**
 * 图像生成基建的公共数据类型（provider 无关）。
 *
 * 这一层只说「要生成什么 / 生成了什么 / 模型能做什么」，不出现任何厂商
 * 的模型 slug、接口地址或鉴权方式；厂商细节全部收在 `providers/` 适配器里。
 */

import { z } from "zod";

/** 测试注入点；默认使用 Node 22 的全局 fetch。 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 资产生成方式：文生图 / 图生图。 */
export const imageSourceSchema = z.enum(["text2image", "image_edit"]);
export type ImageSource = z.infer<typeof imageSourceSchema>;

/** 可控的输出格式；实际落盘格式以下载响应为准。 */
export const imageOutputFormatSchema = z.enum(["png", "jpg", "webp"]);
export type ImageOutputFormat = z.infer<typeof imageOutputFormatSchema>;

/**
 * 归一化分辨率档位。
 *
 * 领域层与落帐只认这四个值；厂商字面量（`1K` / `1024x1024` / `hd`）由 provider
 * 映射过来，避免不同厂商的写法直接进入 ledger。新增档位只改这一处枚举。
 */
export const imageResolutionSchema = z.enum(["1k", "1.5k", "2k", "4k"]);
export type ImageResolution = z.infer<typeof imageResolutionSchema>;

/**
 * 模型能力位：回答「这个模型能不能做这件事」。
 * 参数级的开关（seed / steps …）由 provider 从自身的字段映射推导，不需要手填。
 */
export const imageModelFeatureSchema = z.enum([
  "negative_prompt",
  "steps",
  "guidance",
  "seed",
  "safety_filter",
  "search_grounding",
]);
export type ImageModelFeature = z.infer<typeof imageModelFeatureSchema>;

/** 参数值只允许标量：可直接落帐，不会把结构体写进 meta。 */
export type ImageParamValue = string | number | boolean;

/**
 * 一次生成请求。所有模型共用这套字段，由 provider 按模型能力裁剪；
 * 模型不支持的字段会被明确拒绝，而不是静默丢弃。
 */
export const imageGenerationRequestSchema = z
  .object({
    model: z.string().min(1),
    prompt: z.string().trim().min(1, "prompt 不能为空"),
    negativePrompt: z.string().optional(),
    /** 只用于推导宽高比；模型若直接支持宽高则原样下发。 */
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    aspectRatio: z.string().min(1).optional(),
    /** 归一化分辨率档位；不支持的模型会明确拒绝。 */
    resolution: imageResolutionSchema.optional(),
    /** 图生图输入：本地路径、HTTP(S) URL 或 data URL。 */
    inputImages: z.array(z.string().min(1)).optional(),
    outputFormat: imageOutputFormatSchema.optional(),
    seed: z.number().int().optional(),
    steps: z.number().int().positive().optional(),
    guidance: z.number().nonnegative().optional(),
    /** 厂商专属开关，键名由 provider 白名单校验。 */
    providerOptions: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
      .optional(),
  })
  .strict();
export type ImageGenerationRequest = z.infer<typeof imageGenerationRequestSchema>;

/** 模型能力：由 provider 声明，CLI 与调用方据此展示与校验。 */
export type ImageModelCapabilities = {
  sources: readonly ImageSource[];
  aspectRatios: readonly string[];
  /** 支持的归一化档位；空数组表示该模型不接受分辨率参数。 */
  resolutions: readonly ImageResolution[];
  /** 不指定时模型自己会用的档位；不支持分辨率时为 undefined。 */
  defaultResolution: ImageResolution | undefined;
  outputFormats: readonly ImageOutputFormat[];
  /** 图生图最多几张参考图；0 表示不支持图生图。 */
  maxInputImages: number;
  features: readonly ImageModelFeature[];
};

export type ImageModelInfo = {
  id: string;
  label: string;
  /** provider 稳定标识；领域层只把它当数据，不据此分支。 */
  provider: string;
  capabilities: ImageModelCapabilities;
};

/** provider 完成一次预测后的归一化结果。 */
export type ProviderGeneration = {
  predictionId: string;
  model: string;
  modelRef: string;
  outputUrls: readonly string[];
  /** 归一化后的生效参数（camelCase、provider 无关）；落帐直接写这一份。 */
  params: Readonly<Record<string, ImageParamValue>>;
  /** 厂商私有开关，键名原样回传；领域层不解释它们。 */
  providerOptions: Readonly<Record<string, ImageParamValue>>;
  logs: string;
  metrics: Readonly<Record<string, number>>;
  elapsedMs: number;
};

export type ProviderStatus = {
  ok: true;
  latencyMs: number;
  detail: string;
};

/** 厂商适配器必须实现的接口；领域层只依赖它。 */
export interface ImageProvider {
  readonly id: string;
  listModels(): readonly ImageModelInfo[];
  supports(model: string): boolean;
  generate(
    request: ImageGenerationRequest,
    options?: { signal?: AbortSignal },
  ): Promise<ProviderGeneration>;
  checkConnection(): Promise<ProviderStatus>;
}
