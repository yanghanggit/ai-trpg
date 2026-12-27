import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_EMBEDDING_BATCH_SIZE,
  DEFAULT_EMBEDDING_CONCURRENCY,
  DEFAULT_EMBEDDING_DOCUMENT_PREFIX,
  DEFAULT_EMBEDDING_DTYPE,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_EMBEDDING_POOLING,
  DEFAULT_EMBEDDING_QUERY_PREFIX,
  DEFAULT_RERANK_DTYPE,
  DEFAULT_RERANK_MODEL,
  EMBEDDING_DIMENSIONS,
  type EmbeddingDtype,
  type EmbeddingPooling,
} from "@ai-trpg/embedding/constants";
import { DEFAULT_EMBEDDING_PORT } from "@ai-trpg/shared";

export const DEFAULT_EMBEDDING_CACHE_DIR = fileURLToPath(
  new URL("../.cache/transformers", import.meta.url),
);

export type EmbeddingServiceConfig = {
  host: string;
  port: number;
  model: string;
  dtype: EmbeddingDtype;
  rerankModel: string;
  rerankDtype: EmbeddingDtype;
  cacheDir: string;
  batchSize: number;
  concurrency: number;
  pooling: EmbeddingPooling;
  queryPrefix: string;
  documentPrefix: string;
  dimensions: number;
};

function readPositiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim().length === 0) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${name} 必须是正整数，当前为 ${value}`);
  }
  return parsed;
}

function readDtype(
  value: string | undefined,
  fallback: EmbeddingDtype,
  name: string,
): EmbeddingDtype {
  if (value === undefined || value.trim().length === 0) {
    return fallback;
  }
  if (!["fp32", "fp16", "q8", "q4"].includes(value)) {
    throw new Error(`${name} 必须是 fp32 / fp16 / q8 / q4，当前为 ${value}`);
  }
  return value as EmbeddingDtype;
}

function readPooling(value: string | undefined): EmbeddingPooling {
  if (value === undefined || value.trim().length === 0) {
    return DEFAULT_EMBEDDING_POOLING;
  }
  if (value !== "mean" && value !== "cls") {
    throw new Error(`EMBEDDING_POOLING 必须是 mean / cls，当前为 ${value}`);
  }
  return value;
}

export function loadEmbeddingServiceConfig(
  env: NodeJS.ProcessEnv = process.env,
): EmbeddingServiceConfig {
  return {
    host: env.EMBEDDING_HOST?.trim() || "127.0.0.1",
    port: readPositiveInt(env.EMBEDDING_PORT, DEFAULT_EMBEDDING_PORT, "EMBEDDING_PORT"),
    model: env.EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL,
    dtype: readDtype(env.EMBEDDING_DTYPE, DEFAULT_EMBEDDING_DTYPE, "EMBEDDING_DTYPE"),
    rerankModel: env.RERANK_MODEL?.trim() || DEFAULT_RERANK_MODEL,
    rerankDtype: readDtype(env.RERANK_DTYPE, DEFAULT_RERANK_DTYPE, "RERANK_DTYPE"),
    cacheDir: resolve(env.EMBEDDING_CACHE_DIR?.trim() || DEFAULT_EMBEDDING_CACHE_DIR),
    batchSize: readPositiveInt(
      env.EMBEDDING_BATCH_SIZE,
      DEFAULT_EMBEDDING_BATCH_SIZE,
      "EMBEDDING_BATCH_SIZE",
    ),
    concurrency: readPositiveInt(
      env.EMBEDDING_CONCURRENCY,
      DEFAULT_EMBEDDING_CONCURRENCY,
      "EMBEDDING_CONCURRENCY",
    ),
    pooling: readPooling(env.EMBEDDING_POOLING),
    queryPrefix: env.EMBEDDING_QUERY_PREFIX ?? DEFAULT_EMBEDDING_QUERY_PREFIX,
    documentPrefix: env.EMBEDDING_DOCUMENT_PREFIX ?? DEFAULT_EMBEDDING_DOCUMENT_PREFIX,
    dimensions: EMBEDDING_DIMENSIONS,
  };
}
