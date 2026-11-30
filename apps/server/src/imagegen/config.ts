/**
 * 图像生成配置：目录（provider）声明「模型能做什么」，这里只放「默认用哪个 +
 * 运行策略」。改默认模型 / 默认档位不需要动代码。
 *
 * 优先级：请求显式值 > 本配置 > 目录里该模型的默认档。配置只表达偏好，
 * 不参与能力判断——模型不支持该档位时由服务层回落到目录默认，并留日志。
 *
 * 校验失败抛 `ImageGenError(kind: "config")` 而不是退出进程，CLI 的
 * `--json` 错误契约因此保持一致。
 */

import { z } from "zod";
import { ImageGenError } from "./errors";
import { imageOutputFormatSchema, imageResolutionSchema } from "./types";

/** 代码里的默认值；被 env 覆盖时不生效。 */
export const DEFAULT_IMAGEGEN_CONFIG = {
  defaultModel: "nano-banana",
  defaultResolution: "1k",
  defaultOutputFormat: "png",
  batchConcurrency: 2,
} as const;

/** env 键名集中在这里，`.env.example` 与它保持同源。 */
export const imagegenEnvKeys = {
  defaultModel: "IMAGE_DEFAULT_MODEL",
  defaultResolution: "IMAGE_DEFAULT_RESOLUTION",
  defaultOutputFormat: "IMAGE_DEFAULT_OUTPUT_FORMAT",
  batchConcurrency: "IMAGE_BATCH_CONCURRENCY",
} as const;

export const imagegenConfigSchema = z.object({
  /** 只校验非空；模型是否存在由服务层对照目录判断。 */
  defaultModel: z.string().trim().min(1, "默认模型不能为空"),
  defaultResolution: imageResolutionSchema,
  defaultOutputFormat: imageOutputFormatSchema,
  batchConcurrency: z.number().int().min(1).max(16),
});
export type ImagegenConfig = z.infer<typeof imagegenConfigSchema>;

/** 读取配置：env 优先，缺省回落到代码默认值。 */
export function readImagegenConfig(env: NodeJS.ProcessEnv = process.env): ImagegenConfig {
  const raw = {
    defaultModel: env[imagegenEnvKeys.defaultModel] ?? DEFAULT_IMAGEGEN_CONFIG.defaultModel,
    defaultResolution:
      env[imagegenEnvKeys.defaultResolution] ?? DEFAULT_IMAGEGEN_CONFIG.defaultResolution,
    defaultOutputFormat:
      env[imagegenEnvKeys.defaultOutputFormat] ?? DEFAULT_IMAGEGEN_CONFIG.defaultOutputFormat,
    batchConcurrency:
      env[imagegenEnvKeys.batchConcurrency] === undefined
        ? DEFAULT_IMAGEGEN_CONFIG.batchConcurrency
        : Number(env[imagegenEnvKeys.batchConcurrency]),
  };

  const parsed = imagegenConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`)
      .join("; ");
    throw new ImageGenError("imagegen", `图像生成配置无效（${detail}）`, { kind: "config" });
  }
  return parsed.data;
}
