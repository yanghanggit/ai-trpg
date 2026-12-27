import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { EmbeddingDtype } from "@ai-trpg/embedding/constants";
import {
  EMBEDDING_ENDPOINTS,
  type EmbeddingResponse,
  embeddingHealthSchema,
  embeddingRequestSchema,
  type RerankResponse,
  rerankRequestSchema,
} from "@ai-trpg/embedding/protocol";
import type { EmbeddingProvider } from "@ai-trpg/embedding/types";

const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;

export type EmbeddingServerProvider = Pick<
  EmbeddingProvider,
  "model" | "dimensions" | "embedDocuments" | "embedQuery"
> & {
  readonly dtype: EmbeddingDtype;
  readonly rerankModel: string;
  readonly rerankDtype: EmbeddingDtype;
  rerank(query: string, documents: readonly string[]): Promise<number[]>;
};

export type EmbeddingServerOptions = {
  provider: EmbeddingServerProvider;
  maxBodyBytes?: number;
  logger?: Pick<Console, "error">;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

async function readBody(request: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > maxBytes) {
      throw new HttpError(413, "payload_too_large", `请求体超过上限 ${maxBytes} 字节`);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handleEmbeddings(
  request: IncomingMessage,
  response: ServerResponse,
  options: Required<Pick<EmbeddingServerOptions, "maxBodyBytes">> &
    Pick<EmbeddingServerOptions, "provider">,
): Promise<void> {
  let payload: unknown;
  try {
    payload = JSON.parse(await readBody(request, options.maxBodyBytes));
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    throw new HttpError(400, "invalid_request", "请求体不是合法 JSON");
  }

  const parsed = embeddingRequestSchema.safeParse(payload);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "请求体"}：${issue.message}`)
      .join("；");
    throw new HttpError(400, "invalid_request", message);
  }
  const { provider } = options;
  if (parsed.data.model !== provider.model) {
    throw new HttpError(
      400,
      "model_mismatch",
      `请求的模型 ${parsed.data.model} 与服务配置 ${provider.model} 不一致`,
    );
  }
  const { input, inputType } = parsed.data;
  if (inputType === "query" && Array.isArray(input)) {
    throw new HttpError(400, "invalid_request", "query 输入必须是单个字符串");
  }

  const vectors =
    inputType === "query"
      ? [await provider.embedQuery(input as string)]
      : await provider.embedDocuments(typeof input === "string" ? [input] : input);
  const body: EmbeddingResponse = {
    model: provider.model,
    data: vectors.map((embedding, index) => ({ index, embedding })),
  };
  sendJson(response, 200, body);
}

async function handleRerank(
  request: IncomingMessage,
  response: ServerResponse,
  options: Required<Pick<EmbeddingServerOptions, "maxBodyBytes">> &
    Pick<EmbeddingServerOptions, "provider">,
): Promise<void> {
  let payload: unknown;
  try {
    payload = JSON.parse(await readBody(request, options.maxBodyBytes));
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    throw new HttpError(400, "invalid_request", "请求体不是合法 JSON");
  }

  const parsed = rerankRequestSchema.safeParse(payload);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "请求体"}：${issue.message}`)
      .join("；");
    throw new HttpError(400, "invalid_request", message);
  }
  const { provider } = options;
  if (parsed.data.model !== provider.rerankModel) {
    throw new HttpError(
      400,
      "model_mismatch",
      `请求的 rerank 模型 ${parsed.data.model} 与服务配置 ${provider.rerankModel} 不一致`,
    );
  }

  const scores = await provider.rerank(parsed.data.query, parsed.data.documents);
  if (
    scores.length !== parsed.data.documents.length ||
    scores.some((score) => !Number.isFinite(score))
  ) {
    throw new HttpError(500, "rerank_failed", "rerank 返回的分数无效");
  }
  const ranked = scores
    .map((relevanceScore, index) => ({ index, relevanceScore }))
    .sort((left, right) => right.relevanceScore - left.relevanceScore || left.index - right.index);
  const body: RerankResponse = {
    model: provider.rerankModel,
    results: parsed.data.topN === undefined ? ranked : ranked.slice(0, parsed.data.topN),
  };
  sendJson(response, 200, body);
}

export function createEmbeddingServer(options: EmbeddingServerOptions) {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const logger = options.logger ?? console;
  return createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === EMBEDDING_ENDPOINTS.health) {
        sendJson(
          response,
          200,
          embeddingHealthSchema.parse({
            ok: true,
            model: options.provider.model,
            dtype: options.provider.dtype,
            dimensions: options.provider.dimensions,
            rerankModel: options.provider.rerankModel,
            rerankDtype: options.provider.rerankDtype,
          }),
        );
        return;
      }
      if (request.method === "POST" && url.pathname === EMBEDDING_ENDPOINTS.embeddings) {
        await handleEmbeddings(request, response, {
          provider: options.provider,
          maxBodyBytes,
        });
        return;
      }
      if (request.method === "POST" && url.pathname === EMBEDDING_ENDPOINTS.rerank) {
        await handleRerank(request, response, {
          provider: options.provider,
          maxBodyBytes,
        });
        return;
      }
      throw new HttpError(404, "not_found", `未知路径或方法：${request.method} ${url.pathname}`);
    })().catch((error: unknown) => {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: error.code, message: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[embedding-service] ${message}`);
      sendJson(response, 500, { error: "embedding_failed", message });
    });
  });
}
