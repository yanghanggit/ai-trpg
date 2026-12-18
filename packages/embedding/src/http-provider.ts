import { DEFAULT_EMBEDDING_PORT } from "@ai-trpg/shared";
import {
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_EMBEDDING_SERVICE_TIMEOUT_MS,
  EMBEDDING_DIMENSIONS,
} from "./constants";
import { EMBEDDING_ENDPOINTS, embeddingErrorSchema, embeddingResponseSchema } from "./protocol";
import type { EmbeddingProvider } from "./types";
import { assertVector, normalizeText } from "./validate";

export type HttpEmbeddingProviderOptions = {
  baseUrl?: string;
  model?: string;
  dimensions?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

function readTimeoutMs(value: string | undefined): number {
  if (value === undefined || value.trim().length === 0) {
    return DEFAULT_EMBEDDING_SERVICE_TIMEOUT_MS;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`EMBEDDING_SERVICE_TIMEOUT_MS 必须是正整数，当前为 ${value}`);
  }
  return parsed;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 通过 HTTP 调用 embedding 服务；本地服务与远程 OpenAI 兼容 API 都走这一层。 */
export class HttpEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpEmbeddingProviderOptions = {}) {
    this.baseUrl = (
      options.baseUrl ??
      process.env.EMBEDDING_SERVICE_URL ??
      `http://127.0.0.1:${DEFAULT_EMBEDDING_PORT}`
    ).replace(/\/+$/, "");
    this.model = options.model ?? process.env.EMBEDDING_MODEL ?? DEFAULT_EMBEDDING_MODEL;
    this.dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS;
    this.timeoutMs = options.timeoutMs ?? readTimeoutMs(process.env.EMBEDDING_SERVICE_TIMEOUT_MS);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private async post(body: unknown): Promise<number[][]> {
    const url = `${this.baseUrl}${EMBEDDING_ENDPOINTS.embeddings}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new Error(
        `embedding 服务不可达（${url}）：${describeError(error)}；请确认 embedding 服务已启动`,
      );
    }

    const text = await response.text();
    let payload: unknown;
    try {
      payload = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
      throw new Error(`embedding 服务返回非 JSON 响应（HTTP ${response.status}）`);
    }

    if (!response.ok) {
      const parsedError = embeddingErrorSchema.safeParse(payload);
      const message = parsedError.success ? parsedError.data.message : `HTTP ${response.status}`;
      throw new Error(`embedding 服务调用失败（HTTP ${response.status}）：${message}`);
    }

    const parsed = embeddingResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(`embedding 服务响应格式错误：${parsed.error.message}`);
    }
    if (parsed.data.model !== this.model) {
      throw new Error(
        `embedding 服务返回的模型不一致：期望 ${this.model}，实际 ${parsed.data.model}`,
      );
    }
    const ordered = [...parsed.data.data].sort((left, right) => left.index - right.index);
    return ordered.map((item) => item.embedding);
  }

  private validateVectors(vectors: readonly number[][], expectedCount: number): number[][] {
    if (vectors.length !== expectedCount) {
      throw new Error(`embedding 返回条数不匹配：期望 ${expectedCount}，实际 ${vectors.length}`);
    }
    return vectors.map((vector, index) => {
      assertVector(vector, this.dimensions, index);
      return [...vector];
    });
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    const cleaned = texts.map(normalizeText);
    const emptyIndex = cleaned.findIndex((text) => text.length === 0);
    if (emptyIndex !== -1) {
      throw new Error(`第 ${emptyIndex} 条文本为空，不能生成 embedding`);
    }
    const result = await this.post({
      model: this.model,
      input: cleaned,
      inputType: "document",
    });
    return this.validateVectors(result, cleaned.length);
  }

  async embedQuery(text: string): Promise<number[]> {
    const cleaned = normalizeText(text);
    if (cleaned.length === 0) {
      throw new Error("query 文本为空，不能生成 embedding");
    }
    const result = await this.post({
      model: this.model,
      input: cleaned,
      inputType: "query",
    });
    const [vector] = this.validateVectors(result, 1);
    if (!vector) {
      throw new Error("query embedding 为空");
    }
    return vector;
  }
}
