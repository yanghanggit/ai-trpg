export {
  DEFAULT_EMBEDDING_BATCH_SIZE,
  DEFAULT_EMBEDDING_CONCURRENCY,
  DEFAULT_EMBEDDING_DTYPE,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_RERANK_DTYPE,
  DEFAULT_RERANK_MODEL,
  EMBEDDING_DIMENSIONS,
  type EmbeddingDtype,
} from "@ai-trpg/embedding";

export const DEFAULT_RAG_TOP_K = 5;

export const MAX_RAG_TOP_K = 50;

/** 向量与词法两路召回的候选上限，也是 rerank 前候选池上限；最终仍只返回 topK。 */
export const DEFAULT_RAG_RERANK_CANDIDATES = 20;

/** RRF 融合的平滑常数。 */
export const DEFAULT_RAG_RRF_K = 60;

/** BM25 词频饱和与文档长度归一化参数。 */
export const DEFAULT_RAG_BM25_K1 = 1.2;
export const DEFAULT_RAG_BM25_B = 0.75;
