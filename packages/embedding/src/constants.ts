/** 当前 embedding 模型的固定输出维度；数据库列与 provider 必须一致。 */
export const EMBEDDING_DIMENSIONS = 1024;

/** 默认多语言检索模型。 */
export const DEFAULT_EMBEDDING_MODEL = "Xenova/multilingual-e5-large";

/** 默认多语言重排模型。 */
export const DEFAULT_RERANK_MODEL = "onnx-community/bge-reranker-v2-m3-ONNX";

export type EmbeddingDtype = "fp32" | "fp16" | "q8" | "q4";

export type EmbeddingPooling = "mean" | "cls";

/** 默认使用 8bit 量化模型，减少下载体积与内存占用。 */
export const DEFAULT_EMBEDDING_DTYPE: EmbeddingDtype = "q8";

export const DEFAULT_RERANK_DTYPE: EmbeddingDtype = DEFAULT_EMBEDDING_DTYPE;

export const DEFAULT_EMBEDDING_BATCH_SIZE = 32;

/** 单个 provider 实例同时进行的推理批次数上限。 */
export const DEFAULT_EMBEDDING_CONCURRENCY = 1;

export const DEFAULT_EMBEDDING_POOLING: EmbeddingPooling = "mean";

/** E5 检索模型要求查询与文档分别加前缀。 */
export const DEFAULT_EMBEDDING_QUERY_PREFIX = "query: ";
export const DEFAULT_EMBEDDING_DOCUMENT_PREFIX = "passage: ";

export const DEFAULT_EMBEDDING_SERVICE_TIMEOUT_MS = 60_000;
