import { EMBEDDING_DIMENSIONS } from "@ai-trpg/embedding/constants";
import { HttpEmbeddingProvider } from "@ai-trpg/embedding/http-provider";
import type { EmbeddingProvider } from "@ai-trpg/embedding/types";
import { assertVector, normalizeText } from "@ai-trpg/embedding/validate";

let sharedProvider: HttpEmbeddingProvider | undefined;

/** 进程内共享的 HTTP provider；模型由独立 embedding 服务持有。 */
export function sharedEmbeddingProvider(): HttpEmbeddingProvider {
  sharedProvider ??= new HttpEmbeddingProvider();
  return sharedProvider;
}

export type DeterministicEmbeddingOptions = {
  model?: string;
  dimensions?: number;
  /** 测试或离线调试时按文本指定固定向量；未命中的文本使用稳定哈希向量。 */
  vectors?: Record<string, number[]>;
  /** 可选重排分数；返回顺序需与 documents 对齐。 */
  rerank?: (query: string, documents: readonly string[]) => number[] | Promise<number[]>;
};

/**
 * 不加载模型的确定性 provider。用于单元测试和离线调试；
 * 它不是语义模型，不能替代真实中文 embedding。
 */
export class DeterministicEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  readonly rerank?: (query: string, documents: readonly string[]) => Promise<number[]>;
  private readonly vectors: Record<string, number[]>;

  constructor(options: DeterministicEmbeddingOptions = {}) {
    this.model = options.model ?? "deterministic-v1";
    this.dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS;
    this.vectors = options.vectors ?? {};
    if (options.rerank) {
      const scorer = options.rerank;
      this.rerank = async (query, documents) => scorer(query, documents);
    }
  }

  private vectorFor(text: string, index: number): number[] {
    const normalized = normalizeText(text);
    const fixed = this.vectors[normalized];
    const vector =
      fixed ??
      Array.from({ length: this.dimensions }, (_, dimension) => {
        let seed = 2166136261;
        for (const char of normalized) {
          seed ^= char.codePointAt(0) ?? 0;
          seed = Math.imul(seed, 16777619) >>> 0;
        }
        seed = (Math.imul(seed, 1664525) + 1013904223 + dimension * 2654435761) >>> 0;
        return seed / 0xffffffff - 0.5;
      });
    assertVector(vector, this.dimensions, index);
    return [...vector];
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    return texts.map((text, index) => this.vectorFor(text, index));
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.vectorFor(text, 0);
  }
}
