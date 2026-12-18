/** 当前 embedding 模型的固定输出维度；数据库列与 provider 必须一致。 */
export const EMBEDDING_DIMENSIONS = 384;

/** 默认多语言句子嵌入模型；与中文知识库检索共用一套向量空间。 */
export const DEFAULT_EMBEDDING_MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";

export type EmbeddingDtype = "fp32" | "fp16" | "q8" | "q4";

export type EmbeddingPooling = "mean" | "cls";

/** 默认使用 8bit 量化模型，减少下载体积与内存占用。 */
export const DEFAULT_EMBEDDING_DTYPE: EmbeddingDtype = "q8";

export const DEFAULT_EMBEDDING_BATCH_SIZE = 32;

/** 单个 provider 实例同时进行的推理批次数上限。 */
export const DEFAULT_EMBEDDING_CONCURRENCY = 1;

export const DEFAULT_EMBEDDING_POOLING: EmbeddingPooling = "mean";

export const DEFAULT_EMBEDDING_SERVICE_TIMEOUT_MS = 60_000;
