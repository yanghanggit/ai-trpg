import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertVector,
  DEFAULT_EMBEDDING_BATCH_SIZE,
  DEFAULT_EMBEDDING_CONCURRENCY,
  DEFAULT_EMBEDDING_DOCUMENT_PREFIX,
  DEFAULT_EMBEDDING_DTYPE,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_EMBEDDING_POOLING,
  DEFAULT_EMBEDDING_QUERY_PREFIX,
  EMBEDDING_DIMENSIONS,
  type EmbeddingDtype,
  type EmbeddingPooling,
  type EmbeddingProvider,
  normalizeText,
} from "@ai-trpg/embedding";
import { DEFAULT_EMBEDDING_CACHE_DIR, type EmbeddingServiceConfig } from "./config";

type FeatureExtractor = (
  texts: string[],
  options: { pooling: EmbeddingPooling; normalize: boolean },
) => Promise<{ tolist(): number[] | number[][] }>;

/** 限制同时执行的任务数，其余任务按先来后到排队。 */
export class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(private readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError(`信号量上限必须是正整数，当前为 ${limit}`);
    }
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    } else {
      this.active += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.waiters.shift();
      if (next) {
        next();
      } else {
        this.active -= 1;
      }
    }
  }
}

const MODEL_FILE_BY_DTYPE: Record<EmbeddingDtype, string> = {
  fp32: "onnx/model.onnx",
  fp16: "onnx/model_fp16.onnx",
  q8: "onnx/model_quantized.onnx",
  q4: "onnx/model_q4.onnx",
};

const MODEL_METADATA_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json"] as const;

export function requiredLocalModelFiles(dtype: EmbeddingDtype): string[] {
  return [...MODEL_METADATA_FILES, MODEL_FILE_BY_DTYPE[dtype]];
}

/** 只认本地缓存：模型文件缺失直接报错，不联网下载。 */
export function assertLocalEmbeddingModel(options: {
  model: string;
  dtype: EmbeddingDtype;
  cacheDir: string;
}): void {
  const dir = resolve(options.cacheDir, options.model);
  const missing = requiredLocalModelFiles(options.dtype).filter(
    (file) => !existsSync(resolve(dir, file)),
  );
  if (missing.length > 0) {
    throw new Error(
      `本地缺少 embedding 模型文件（不联网下载）：${missing.map((file) => resolve(dir, file)).join("，")}`,
    );
  }
}

export type LocalEmbeddingOptions = {
  model?: string;
  dtype?: EmbeddingDtype;
  cacheDir?: string;
  batchSize?: number;
  concurrency?: number;
  pooling?: EmbeddingPooling;
  queryPrefix?: string;
  documentPrefix?: string;
  dimensions?: number;
};

/** 在 embedding 服务进程内运行 Transformers.js；模型按需加载。 */
export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  readonly dtype: EmbeddingDtype;
  readonly dimensions: number;
  private readonly cacheDir: string;
  private readonly batchSize: number;
  private readonly pooling: EmbeddingPooling;
  private readonly queryPrefix: string;
  private readonly documentPrefix: string;
  private readonly semaphore: Semaphore;
  private extractorPromise: Promise<FeatureExtractor> | undefined;

  constructor(options: LocalEmbeddingOptions = {}) {
    this.model = options.model ?? DEFAULT_EMBEDDING_MODEL;
    this.dtype = options.dtype ?? DEFAULT_EMBEDDING_DTYPE;
    this.dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS;
    this.cacheDir = resolve(options.cacheDir ?? DEFAULT_EMBEDDING_CACHE_DIR);
    this.batchSize = options.batchSize ?? DEFAULT_EMBEDDING_BATCH_SIZE;
    this.pooling = options.pooling ?? DEFAULT_EMBEDDING_POOLING;
    this.queryPrefix = options.queryPrefix ?? DEFAULT_EMBEDDING_QUERY_PREFIX;
    this.documentPrefix = options.documentPrefix ?? DEFAULT_EMBEDDING_DOCUMENT_PREFIX;
    if (!Number.isInteger(this.batchSize) || this.batchSize < 1) {
      throw new Error(`EMBEDDING_BATCH_SIZE 必须是正整数，当前为 ${this.batchSize}`);
    }
    const concurrency = options.concurrency ?? DEFAULT_EMBEDDING_CONCURRENCY;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new Error(`EMBEDDING_CONCURRENCY 必须是正整数，当前为 ${concurrency}`);
    }
    this.semaphore = new Semaphore(concurrency);
  }

  private async getExtractor(): Promise<FeatureExtractor> {
    if (!this.extractorPromise) {
      this.extractorPromise = (async () => {
        assertLocalEmbeddingModel({
          model: this.model,
          dtype: this.dtype,
          cacheDir: this.cacheDir,
        });
        const { env, pipeline } = await import("@huggingface/transformers");
        env.cacheDir = this.cacheDir;
        env.allowRemoteModels = false;
        return (await pipeline("feature-extraction", this.model, {
          dtype: this.dtype,
        })) as unknown as FeatureExtractor;
      })();
    }
    return this.extractorPromise;
  }

  private async embed(texts: readonly string[], prefix: string): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    const cleaned = texts.map(normalizeText);
    const emptyIndex = cleaned.findIndex((text) => text.length === 0);
    if (emptyIndex !== -1) {
      throw new Error(`第 ${emptyIndex} 条文本为空，不能生成 embedding`);
    }

    const extractor = await this.getExtractor();
    const embeddings: number[][] = [];
    for (let offset = 0; offset < cleaned.length; offset += this.batchSize) {
      const batch = cleaned
        .slice(offset, offset + this.batchSize)
        .map((text) => `${prefix}${text}`);
      const output = await this.semaphore.run(() =>
        extractor(batch, { pooling: this.pooling, normalize: true }),
      );
      const raw = output.tolist();
      const rows = Array.isArray(raw[0]) ? (raw as number[][]) : [raw as number[]];
      if (rows.length !== batch.length) {
        throw new Error(`embedding 返回条数不匹配：期望 ${batch.length}，实际 ${rows.length}`);
      }
      rows.forEach((vector, index) => {
        assertVector(vector, this.dimensions, offset + index);
        embeddings.push([...vector]);
      });
    }
    return embeddings;
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    return this.embed(texts, this.documentPrefix);
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([text], this.queryPrefix);
    if (!vector) {
      throw new Error("query embedding 为空");
    }
    return vector;
  }
}

/** 由服务配置构造本地 provider，供进程入口使用。 */
export function localProviderFromConfig(config: EmbeddingServiceConfig): LocalEmbeddingProvider {
  return new LocalEmbeddingProvider({
    model: config.model,
    dtype: config.dtype,
    cacheDir: config.cacheDir,
    batchSize: config.batchSize,
    concurrency: config.concurrency,
    pooling: config.pooling,
    queryPrefix: config.queryPrefix,
    documentPrefix: config.documentPrefix,
    dimensions: config.dimensions,
  });
}
