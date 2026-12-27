import { createHash } from "node:crypto";
import type { EmbeddingProvider } from "@ai-trpg/embedding/types";
import {
  and,
  arrayOverlaps,
  cosineDistance,
  eq,
  gte,
  inArray,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/pool";
import { vectorDocuments, vectorDocumentTerms } from "../db/schema";
import {
  DEFAULT_RAG_BM25_B,
  DEFAULT_RAG_BM25_K1,
  DEFAULT_RAG_RERANK_CANDIDATES,
  DEFAULT_RAG_RRF_K,
  DEFAULT_RAG_TOP_K,
  MAX_RAG_TOP_K,
} from "./constants";
import { knowledgeFacts, sameKnowledgeAccess } from "./facts";
import { extractLexicalTerms } from "./lexical";
import {
  type IndexDocumentsOptions,
  type KnowledgeBase,
  type RagDocumentInput,
  type RagIndexResult,
  type RagMetadata,
  type RagSearchOptions,
  type RagSearchResult,
  SPEECH_EXAMPLE_DOC_TYPE,
  type SpeechExample,
} from "./types";

function normalizeContent(content: string): string {
  return content.trim();
}

/** 内容 hash 用于幂等 upsert；同 collection 下相同内容只保留一行。 */
export function contentHash(content: string): string {
  return createHash("sha256").update(normalizeContent(content), "utf8").digest("hex");
}

function normalizeAccess(access: readonly string[] | undefined): string[] {
  const normalized = [...new Set((access ?? []).map((tag) => tag.trim()))];
  if (normalized.some((tag) => tag.length === 0)) {
    throw new Error("知识文档的 access 标签不能为空");
  }
  return normalized;
}

function normalizeDocument(document: RagDocumentInput): RagDocumentInput {
  const content = normalizeContent(document.content);
  if (content.length === 0) {
    throw new Error("知识文档内容不能为空");
  }
  return {
    content,
    access: normalizeAccess(document.access),
    ...(document.title?.trim() ? { title: document.title.trim() } : {}),
    ...(document.source?.trim() ? { source: document.source.trim() } : {}),
    ...(document.docType?.trim() ? { docType: document.docType.trim() } : {}),
    ...(document.metadata ? { metadata: document.metadata } : {}),
  };
}

/** 把 `分类 -> 条目[]` 展开成独立的可检索文档。 */
export function knowledgeBaseDocuments(
  knowledgeBase: KnowledgeBase,
  defaults: Pick<RagDocumentInput, "source" | "docType"> = {},
): RagDocumentInput[] {
  return knowledgeFacts(knowledgeBase).map((fact) => ({
    content: fact.content,
    access: fact.access,
    ...(defaults.source ? { source: defaults.source } : {}),
    docType: defaults.docType ?? "knowledge",
    metadata: { category: fact.category },
  }));
}

/** 元数据只放可 JSON 序列化的值：顺序存 `order`，标签与适用动作存数组。 */
export function speechExampleDocuments(
  examples: readonly SpeechExample[],
  defaults: Pick<RagDocumentInput, "source" | "docType"> = {},
): RagDocumentInput[] {
  return examples.map((example, order) => ({
    content: example.text,
    access: [],
    ...(defaults.source ? { source: defaults.source } : {}),
    docType: defaults.docType ?? SPEECH_EXAMPLE_DOC_TYPE,
    metadata: {
      order,
      ...(example.tags === undefined ? {} : { tags: example.tags }),
      ...(example.actions === undefined ? {} : { actions: example.actions }),
    },
  }));
}

function assertCollection(collection: string): string {
  const value = collection.trim();
  if (value.length === 0) {
    throw new Error("collection 不能为空");
  }
  return value;
}

/** 生成并写入 embedding 与词法索引；数据库写入在一个短事务内完成。 */
export async function indexDocuments(
  db: Database,
  provider: EmbeddingProvider,
  collection: string,
  documents: readonly RagDocumentInput[],
  options: IndexDocumentsOptions = {},
): Promise<RagIndexResult> {
  const targetCollection = assertCollection(collection);
  const normalized = documents.map(normalizeDocument);
  if (normalized.length === 0) {
    const removed = options.pruneMissing ? await deleteCollection(db, targetCollection) : 0;
    return { collection: targetCollection, written: 0, removed };
  }

  // 同一批里出现重复内容时只保留第一条，避免 ON CONFLICT 在同一语句内命中两次。
  const unique = new Map<string, RagDocumentInput>();
  for (const document of normalized) {
    const hash = contentHash(document.content);
    const previous = unique.get(hash);
    if (previous) {
      if (!sameKnowledgeAccess(previous.access ?? [], document.access ?? [])) {
        throw new Error(`同一段正文出现不同访问门槛: ${document.content.slice(0, 24)}…`);
      }
      continue;
    }
    unique.set(hash, document);
  }
  const documentsToWrite = [...unique.values()];
  const lexicalByHash = new Map(
    [...unique.entries()].map(([hash, document]) => [hash, extractLexicalTerms(document.content)]),
  );

  const embeddings = await provider.embedDocuments(
    documentsToWrite.map((document) => document.content),
  );
  if (embeddings.length !== documentsToWrite.length) {
    throw new Error(
      `embedding 数量不匹配：文档 ${documentsToWrite.length}，向量 ${embeddings.length}`,
    );
  }

  const now = new Date();
  const rows = documentsToWrite.map((document, index) => {
    const embedding = embeddings[index];
    if (!embedding) {
      throw new Error(`缺少第 ${index} 条文档的 embedding`);
    }
    const hash = contentHash(document.content);
    return {
      id: crypto.randomUUID(),
      collection: targetCollection,
      source: document.source ?? null,
      docType: document.docType ?? null,
      title: document.title ?? null,
      content: document.content,
      contentHash: hash,
      access: normalizeAccess(document.access),
      metadata: (document.metadata ?? {}) as RagMetadata,
      embedding,
      embeddingModel: provider.model,
      lexicalLength: lexicalByHash.get(hash)?.length ?? 0,
      createdAt: now,
      updatedAt: now,
    };
  });

  const hashes = rows.map((row) => row.contentHash);
  let removed = 0;
  await db.transaction(async (tx) => {
    const batchSize = 100;
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const batch = rows.slice(offset, offset + batchSize);
      const written = await tx
        .insert(vectorDocuments)
        .values(batch)
        .onConflictDoUpdate({
          target: [vectorDocuments.collection, vectorDocuments.contentHash],
          set: {
            source: sql`excluded.source`,
            docType: sql`excluded.doc_type`,
            title: sql`excluded.title`,
            metadata: sql`excluded.metadata`,
            access: sql`excluded.access`,
            embedding: sql`excluded.embedding`,
            embeddingModel: sql`excluded.embedding_model`,
            lexicalLength: sql`excluded.lexical_length`,
            updatedAt: sql`excluded.updated_at`,
          },
        })
        .returning({ id: vectorDocuments.id, contentHash: vectorDocuments.contentHash });
      const writtenIds = written.map((row) => row.id);
      await tx
        .delete(vectorDocumentTerms)
        .where(inArray(vectorDocumentTerms.documentId, writtenIds));
      const termRows = written.flatMap(({ id, contentHash: hash }) => {
        const lexical = lexicalByHash.get(hash);
        if (!lexical) {
          throw new Error(`缺少内容 ${hash} 的词法特征`);
        }
        return lexical.terms.map((entry) => ({
          documentId: id,
          collection: targetCollection,
          term: entry.term,
          termFrequency: entry.frequency,
        }));
      });
      for (let termOffset = 0; termOffset < termRows.length; termOffset += 1000) {
        await tx.insert(vectorDocumentTerms).values(termRows.slice(termOffset, termOffset + 1000));
      }
    }
    if (options.pruneMissing) {
      // 同步语义：本批之外的旧行（改过的文案、删掉的条目）清掉。
      // 换了模型但内容没变的行，已经在上面的 upsert 里更新成新向量，不需要单独处理。
      const dropped = await tx
        .delete(vectorDocuments)
        .where(
          and(
            eq(vectorDocuments.collection, targetCollection),
            notInArray(vectorDocuments.contentHash, hashes),
          ),
        )
        .returning({ id: vectorDocuments.id });
      removed = dropped.length;
    }
  });

  return { collection: targetCollection, written: rows.length, removed };
}

/** collection 里现有文档的正文 / 模型 / 门槛与词法索引计数，用于入库对账。 */
export async function listCollectionDocuments(
  db: Database,
  collection: string,
): Promise<
  {
    id: string;
    contentHash: string;
    content: string;
    access: string[];
    docType: string | null;
    metadata: RagMetadata;
    embeddingModel: string;
    lexicalLength: number;
    termCount: number;
  }[]
> {
  const targetCollection = assertCollection(collection);
  const documents = await db
    .select({
      id: vectorDocuments.id,
      contentHash: vectorDocuments.contentHash,
      content: vectorDocuments.content,
      access: vectorDocuments.access,
      docType: vectorDocuments.docType,
      metadata: vectorDocuments.metadata,
      embeddingModel: vectorDocuments.embeddingModel,
      lexicalLength: vectorDocuments.lexicalLength,
    })
    .from(vectorDocuments)
    .where(eq(vectorDocuments.collection, targetCollection));
  const counts = await db
    .select({
      documentId: vectorDocumentTerms.documentId,
      count: sql<number>`count(*)::int`,
    })
    .from(vectorDocumentTerms)
    .where(eq(vectorDocumentTerms.collection, targetCollection))
    .groupBy(vectorDocumentTerms.documentId);
  const countByDocument = new Map(counts.map((row) => [row.documentId, Number(row.count)]));
  return documents.map((document) => ({
    ...document,
    metadata: document.metadata ?? {},
    termCount: countByDocument.get(document.id) ?? 0,
  }));
}

/** 只按当前 collection 与 provider.model 检索，避免不同模型向量混用。 */
export async function searchDocuments(
  db: Database,
  provider: EmbeddingProvider,
  collection: string,
  query: string,
  options: RagSearchOptions = {},
): Promise<RagSearchResult[]> {
  const targetCollection = assertCollection(collection);
  const text = query.trim();
  if (text.length === 0) {
    throw new Error("检索 query 不能为空");
  }

  const topK = options.topK ?? DEFAULT_RAG_TOP_K;
  if (!Number.isInteger(topK) || topK < 1 || topK > MAX_RAG_TOP_K) {
    throw new Error(`topK 必须是 1..${MAX_RAG_TOP_K} 的整数，当前为 ${topK}`);
  }
  const minSimilarity = options.minSimilarity;
  if (
    minSimilarity !== undefined &&
    (!Number.isFinite(minSimilarity) || minSimilarity < -1 || minSimilarity > 1)
  ) {
    throw new Error(`minSimilarity 必须在 [-1, 1] 内，当前为 ${minSimilarity}`);
  }

  const queryEmbedding = await provider.embedQuery(text);
  const distance = cosineDistance(vectorDocuments.embedding, queryEmbedding);
  const similarity = sql<number>`1 - (${distance})`;
  const conditions = [
    eq(vectorDocuments.collection, targetCollection),
    eq(vectorDocuments.embeddingModel, provider.model),
  ];
  if (options.docType) {
    conditions.push(eq(vectorDocuments.docType, options.docType.trim()));
  }
  if (options.access !== undefined) {
    const access = normalizeAccess(options.access);
    const readable =
      access.length === 0
        ? sql`cardinality(${vectorDocuments.access}) = 0`
        : or(
            sql`cardinality(${vectorDocuments.access}) = 0`,
            arrayOverlaps(vectorDocuments.access, access),
          );
    if (readable) {
      conditions.push(readable);
    }
  }
  if (minSimilarity !== undefined) {
    conditions.push(gte(similarity, minSimilarity));
  }

  const rerank = options.rerank === false ? undefined : provider.rerank?.bind(provider);
  const candidateLimit = Math.min(MAX_RAG_TOP_K, Math.max(topK, DEFAULT_RAG_RERANK_CANDIDATES));
  const selection = {
    id: vectorDocuments.id,
    content: vectorDocuments.content,
    contentHash: vectorDocuments.contentHash,
    access: vectorDocuments.access,
    title: vectorDocuments.title,
    source: vectorDocuments.source,
    docType: vectorDocuments.docType,
    metadata: vectorDocuments.metadata,
    similarity,
  };
  type SelectedRow = {
    id: string;
    content: string;
    contentHash: string;
    access: string[];
    title: string | null;
    source: string | null;
    docType: string | null;
    metadata: RagMetadata;
    similarity: number;
  };

  const vectorRows: SelectedRow[] = (
    await db
      .select(selection)
      .from(vectorDocuments)
      .where(and(...conditions))
      .orderBy(distance)
      .limit(candidateLimit)
  ).map((row) => ({ ...row, similarity: Number(row.similarity) }));

  const queryTerms = [...new Set(extractLexicalTerms(text).terms.map((entry) => entry.term))];
  let lexicalRows: SelectedRow[] = [];
  if (queryTerms.length > 0) {
    const queryVector = JSON.stringify(queryEmbedding);
    const termParams = sql.join(
      queryTerms.map((term) => sql`${term}`),
      sql`, `,
    );
    const executed = await db.execute(sql`
      WITH query_terms AS (
        SELECT DISTINCT term FROM unnest(ARRAY[${termParams}]) AS terms(term)
      ),
      corpus AS (
        SELECT count(*)::float AS total,
               coalesce(avg("vector_documents"."lexical_length"), 0)::float AS avg_length
        FROM "vector_documents"
        WHERE "vector_documents"."collection" = ${targetCollection}
          AND "vector_documents"."embedding_model" = ${provider.model}
      ),
      df AS (
        SELECT "vector_document_terms"."term", count(*)::float AS df
        FROM "vector_document_terms"
        JOIN "vector_documents"
          ON "vector_documents"."id" = "vector_document_terms"."document_id"
        WHERE "vector_documents"."collection" = ${targetCollection}
          AND "vector_documents"."embedding_model" = ${provider.model}
          AND "vector_document_terms"."collection" = ${targetCollection}
          AND "vector_document_terms"."term" IN (SELECT term FROM query_terms)
        GROUP BY "vector_document_terms"."term"
      ),
      scored AS (
        SELECT "vector_documents"."id",
               "vector_documents"."content",
               "vector_documents"."content_hash",
               "vector_documents"."access",
               "vector_documents"."title",
               "vector_documents"."source",
               "vector_documents"."doc_type",
               "vector_documents"."metadata",
               1 - ("vector_documents"."embedding" <=> ${queryVector}::vector) AS similarity,
               SUM(
                 ln(1 + (corpus.total - df.df + 0.5) / (df.df + 0.5)) *
                 ("vector_document_terms"."term_frequency" * (${DEFAULT_RAG_BM25_K1}::double precision + 1)) /
                 ("vector_document_terms"."term_frequency" + ${DEFAULT_RAG_BM25_K1}::double precision * (1 - ${DEFAULT_RAG_BM25_B}::double precision + ${DEFAULT_RAG_BM25_B}::double precision * "vector_documents"."lexical_length" / NULLIF(corpus.avg_length, 0)))
               ) AS score
        FROM "vector_documents"
        JOIN "vector_document_terms"
          ON "vector_document_terms"."document_id" = "vector_documents"."id"
        JOIN df ON df.term = "vector_document_terms"."term"
        CROSS JOIN corpus
        WHERE ${and(...conditions)}
        GROUP BY "vector_documents"."id", corpus.total, corpus.avg_length
      )
      SELECT id, content, content_hash, access, title, source, doc_type, metadata, similarity
      FROM scored
      ORDER BY score DESC, content_hash
      LIMIT ${candidateLimit}
    `);
    const rows = executed.rows as unknown as {
      id: string;
      content: string;
      content_hash: string;
      access: string[];
      title: string | null;
      source: string | null;
      doc_type: string | null;
      metadata: RagMetadata;
      similarity: number | string;
    }[];
    lexicalRows = rows.map((row) => ({
      id: row.id,
      content: row.content,
      contentHash: row.content_hash,
      access: row.access,
      title: row.title,
      source: row.source,
      docType: row.doc_type,
      metadata: row.metadata,
      similarity: Number(row.similarity),
    }));
  }
  const lexicalMatches = lexicalRows;

  const merged = new Map<string, { row: SelectedRow; vectorRank?: number; lexicalRank?: number }>();
  vectorRows.forEach((row, index) => {
    merged.set(row.id, { row, vectorRank: index + 1 });
  });
  lexicalMatches.forEach((row, index) => {
    const existing = merged.get(row.id);
    if (existing) {
      existing.lexicalRank = index + 1;
    } else {
      merged.set(row.id, { row, lexicalRank: index + 1 });
    }
  });

  const results = [...merged.values()]
    .map((entry) => ({
      ...entry,
      score:
        (entry.vectorRank ? 1 / (DEFAULT_RAG_RRF_K + entry.vectorRank) : 0) +
        (entry.lexicalRank ? 1 / (DEFAULT_RAG_RRF_K + entry.lexicalRank) : 0),
    }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        (left.vectorRank ?? Number.POSITIVE_INFINITY) -
          (right.vectorRank ?? Number.POSITIVE_INFINITY) ||
        (left.lexicalRank ?? Number.POSITIVE_INFINITY) -
          (right.lexicalRank ?? Number.POSITIVE_INFINITY) ||
        left.row.contentHash.localeCompare(right.row.contentHash),
    )
    .slice(0, candidateLimit)
    .map(({ row }) => row);
  if (!rerank || results.length <= 1) {
    return results.slice(0, topK);
  }

  const scores = await rerank(
    text,
    results.map((result) => result.content),
  );
  if (scores.length !== results.length) {
    throw new Error(`rerank 返回条数不匹配：期望 ${results.length}，实际 ${scores.length}`);
  }
  if (scores.some((score) => !Number.isFinite(score))) {
    throw new Error("rerank 返回的分数包含非有限值");
  }
  return results
    .map((result, index) => ({ result, index, score: scores[index] ?? Number.NEGATIVE_INFINITY }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, topK)
    .map(({ result }) => result);
}

/** 清空一个 collection；仅供开发/测试与重建索引使用。 */
export async function deleteCollection(db: Database, collection: string): Promise<number> {
  const targetCollection = assertCollection(collection);
  const deleted = await db
    .delete(vectorDocuments)
    .where(eq(vectorDocuments.collection, targetCollection))
    .returning({ id: vectorDocuments.id });
  return deleted.length;
}

export async function countCollection(db: Database, collection: string): Promise<number> {
  const targetCollection = assertCollection(collection);
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(vectorDocuments)
    .where(eq(vectorDocuments.collection, targetCollection));
  return Number(row?.count ?? 0);
}
