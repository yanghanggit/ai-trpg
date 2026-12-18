/** 文本向量 provider：本地服务、远程 API 与测试替身都实现这个接口。 */
export type EmbeddingProvider = {
  readonly model: string;
  readonly dimensions: number;
  readonly rerankModel?: string;
  embedDocuments(texts: readonly string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
  /** 按输入顺序返回 query 与每篇文档的相关性分数。 */
  rerank?(query: string, documents: readonly string[]): Promise<number[]>;
};
