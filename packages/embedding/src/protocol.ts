import { z } from "zod";

export const EMBEDDING_ENDPOINTS = {
  embeddings: "/v1/embeddings",
  health: "/health",
} as const;

export const embeddingInputTypeSchema = z.enum(["query", "document"]);
export type EmbeddingInputType = z.infer<typeof embeddingInputTypeSchema>;

export const embeddingRequestSchema = z
  .object({
    model: z.string().min(1),
    input: z.union([z.string(), z.array(z.string()).min(1)]),
    inputType: embeddingInputTypeSchema.default("document"),
  })
  .strict();
export type EmbeddingRequest = z.infer<typeof embeddingRequestSchema>;

export const embeddingResponseSchema = z.object({
  model: z.string().min(1),
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number()),
    }),
  ),
});
export type EmbeddingResponse = z.infer<typeof embeddingResponseSchema>;

export const embeddingHealthSchema = z
  .object({
    ok: z.literal(true),
    model: z.string().min(1),
    dtype: z.string().min(1),
    dimensions: z.number().int().positive(),
  })
  .strict();
export type EmbeddingHealth = z.infer<typeof embeddingHealthSchema>;

export const embeddingErrorSchema = z.object({
  error: z.string().min(1),
  message: z.string(),
});
export type EmbeddingErrorResponse = z.infer<typeof embeddingErrorSchema>;
