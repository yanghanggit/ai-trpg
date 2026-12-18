/** 文本向量 provider：本地服务、远程 API 与测试替身都实现这个接口。 */
export type EmbeddingProvider = {
  readonly model: string;
  readonly dimensions: number;
  embedDocuments(texts: readonly string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
};
