import type { Database } from "../db/pool";
import { knowledgeFacts, sameKnowledgeAccess } from "./facts";
import { extractLexicalTerms } from "./lexical";
import { contentHash, listCollectionDocuments, speechExampleDocuments } from "./store";
import type { KnowledgeAccess, KnowledgeBase, SpeechExample } from "./types";

/** collection 与知识库、当前模型的对账结果；`inSync` 为真时可跳过同步。 */
export type CollectionReport = {
  collection: string;
  count: number;
  expected: number;
  missing: { count: number; samples: string[] };
  orphan: { count: number; samples: string[] };
  accessDrift: {
    count: number;
    samples: { content: string; expected: KnowledgeAccess; actual: string[] }[];
  };
  staleModel: number;
  lexicalDrift: number;
  inSync: boolean;
};

/** 对账缺失、孤儿、访问门槛漂移与旧模型；`rag check` 与建局按需同步共用。 */
export async function checkCollection(
  db: Database,
  collection: string,
  knowledge: KnowledgeBase,
  model: string,
): Promise<CollectionReport> {
  const documents = await listCollectionDocuments(db, collection);
  const expected = new Map(
    knowledgeFacts(knowledge).map((fact) => [contentHash(fact.content), fact] as const),
  );
  const actual = new Map(documents.map((doc) => [doc.contentHash, doc] as const));
  const missing = [...expected.entries()]
    .filter(([hash]) => !actual.has(hash))
    .map(([, fact]) => fact.content);
  const orphan = [...actual.entries()]
    .filter(([hash]) => !expected.has(hash))
    .map(([, doc]) => doc.content);
  const accessDrift = [...expected.values()].flatMap((fact) => {
    const doc = actual.get(contentHash(fact.content));
    if (!doc || sameKnowledgeAccess(doc.access, fact.access)) {
      return [];
    }
    return [
      {
        content: fact.content.slice(0, 40),
        expected: fact.access,
        actual: doc.access,
      },
    ];
  });
  const staleModel = documents.filter((doc) => doc.embeddingModel !== model).length;
  const lexicalDrift = [...expected.entries()].filter(([hash, fact]) => {
    const doc = actual.get(hash);
    if (!doc) {
      return false;
    }
    const lexical = extractLexicalTerms(fact.content);
    return doc.lexicalLength !== lexical.length || doc.termCount !== lexical.terms.length;
  }).length;
  return {
    collection,
    count: documents.length,
    expected: expected.size,
    missing: { count: missing.length, samples: missing.slice(0, 5) },
    orphan: { count: orphan.length, samples: orphan.slice(0, 5) },
    accessDrift: { count: accessDrift.length, samples: accessDrift.slice(0, 5) },
    staleModel,
    lexicalDrift,
    inSync:
      missing.length === 0 &&
      orphan.length === 0 &&
      accessDrift.length === 0 &&
      staleModel === 0 &&
      lexicalDrift === 0,
  };
}

function sameMetadataValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((entry, index) => sameMetadataValue(entry, right[index]))
    );
  }
  return left === right;
}

export type SpeechExampleCollectionReport = {
  collection: string;
  count: number;
  expected: number;
  missing: { count: number; samples: string[] };
  orphan: { count: number; samples: string[] };
  staleModel: number;
  lexicalDrift: number;
  metadataDrift: number;
  inSync: boolean;
};

/** 缺行、孤儿、旧模型、词法或 metadata 漂移任一成立都需要重建。 */
export async function checkSpeechExamples(
  db: Database,
  collection: string,
  examples: readonly SpeechExample[],
  model: string,
): Promise<SpeechExampleCollectionReport> {
  const documents = await listCollectionDocuments(db, collection);
  const expectedDocs = speechExampleDocuments(examples);
  const expected = new Map(expectedDocs.map((doc) => [contentHash(doc.content), doc] as const));
  const actual = new Map(documents.map((doc) => [doc.contentHash, doc] as const));
  const missing = [...expected.entries()]
    .filter(([hash]) => !actual.has(hash))
    .map(([, doc]) => doc.content);
  const orphan = [...actual.entries()]
    .filter(([hash]) => !expected.has(hash))
    .map(([, doc]) => doc.content);
  const metadataDrift = [...expected.entries()].filter(([hash, doc]) => {
    const actualDoc = actual.get(hash);
    if (!actualDoc) {
      return false;
    }
    const expectedMeta = doc.metadata ?? {};
    const actualMeta = actualDoc.metadata ?? {};
    return (
      expectedMeta.order !== actualMeta.order ||
      !sameMetadataValue(expectedMeta.tags ?? null, actualMeta.tags ?? null) ||
      !sameMetadataValue(expectedMeta.actions ?? null, actualMeta.actions ?? null)
    );
  }).length;
  const staleModel = documents.filter((doc) => doc.embeddingModel !== model).length;
  const lexicalDrift = [...expected.entries()].filter(([hash, doc]) => {
    const actualDoc = actual.get(hash);
    if (!actualDoc) {
      return false;
    }
    const lexical = extractLexicalTerms(doc.content);
    return (
      actualDoc.lexicalLength !== lexical.length || actualDoc.termCount !== lexical.terms.length
    );
  }).length;
  return {
    collection,
    count: documents.length,
    expected: expected.size,
    missing: { count: missing.length, samples: missing.slice(0, 5) },
    orphan: { count: orphan.length, samples: orphan.slice(0, 5) },
    staleModel,
    lexicalDrift,
    metadataDrift,
    inSync:
      missing.length === 0 &&
      orphan.length === 0 &&
      staleModel === 0 &&
      lexicalDrift === 0 &&
      metadataDrift === 0,
  };
}
