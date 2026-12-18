import type { Database } from "../db/pool";
import { checkCollection, checkSpeechExamples } from "./reconcile";
import {
  countCollection,
  indexDocuments,
  knowledgeBaseDocuments,
  speechExampleDocuments,
} from "./store";
import type {
  EmbeddingProvider,
  KnowledgeBase,
  RagDocumentInput,
  RagIndexResult,
  SpeechExample,
} from "./types";

/**
 * 剧本标识 + 内容版本决定知识库作用域；版本升级后不会混用旧向量。
 *
 * 第一个参数必须是稳定的剧本标识（`World.contentKey`），不是展示名：剧本改名时
 * collection 不能跟着变，否则知识库会静默变成孤儿。
 */
export function worldCollection(contentKey: string, contentVersion: string): string {
  const name = contentKey.trim();
  const version = contentVersion.trim();
  if (name.length === 0 || version.length === 0) {
    throw new Error("worldCollection 需要非空的 contentKey 与 contentVersion");
  }
  return `world:${name}:${version}`;
}

/**
 * 个人知识库的作用域：同一个世界版本下按 actor 的稳定 key 隔离，owner 专属。
 */
export function personalCollection(
  contentKey: string,
  contentVersion: string,
  actorKey: string,
): string {
  const name = contentKey.trim();
  const version = contentVersion.trim();
  const actor = actorKey.trim();
  if (name.length === 0 || version.length === 0 || actor.length === 0) {
    throw new Error("personalCollection 需要非空的 contentKey、contentVersion 与 actorKey");
  }
  return `actor:${name}:${version}:${actor}`;
}

/** 口语例句按 actor 隔离的独立 collection，不被 `recall_self` 混检。 */
export function speechCollection(
  contentKey: string,
  contentVersion: string,
  actorKey: string,
): string {
  const name = contentKey.trim();
  const version = contentVersion.trim();
  const actor = actorKey.trim();
  if (name.length === 0 || version.length === 0 || actor.length === 0) {
    throw new Error("speechCollection 需要非空的 contentKey、contentVersion 与 actorKey");
  }
  return `actor-style:${name}:${version}:${actor}`;
}

/**
 * 把种子知识库同步进指定 collection。
 *
 * 这是“同步”而不是“追加”：seed 是唯一事实源，改动或删除的条目要一起消失，
 * 否则旧向量会留在库里继续被检索到。
 */
export async function indexKnowledgeBase(
  db: Database,
  provider: EmbeddingProvider,
  collection: string,
  knowledgeBase: KnowledgeBase,
  defaults: Pick<RagDocumentInput, "source" | "docType"> = {},
): Promise<RagIndexResult> {
  return indexDocuments(db, provider, collection, knowledgeBaseDocuments(knowledgeBase, defaults), {
    pruneMissing: true,
  });
}

/** 按需同步结果；`skipped` 表示已与知识库、当前模型一致。 */
export type KnowledgeSyncResult = RagIndexResult & {
  action: "skipped" | "indexed";
  count: number;
};

/** 同一 collection 串行同步，避免并发建局重复推理；仅当前进程生效，跨进程靠唯一键与幂等写入。 */
const collectionLocks = new Map<string, Promise<void>>();

async function withCollectionLock<T>(collection: string, task: () => Promise<T>): Promise<T> {
  const previous = collectionLocks.get(collection) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  collectionLocks.set(collection, tail);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (collectionLocks.get(collection) === tail) {
      collectionLocks.delete(collection);
    }
  }
}

export async function indexSpeechExamples(
  db: Database,
  provider: EmbeddingProvider,
  collection: string,
  examples: readonly SpeechExample[],
  defaults: Pick<RagDocumentInput, "source" | "docType"> = {},
): Promise<RagIndexResult> {
  return indexDocuments(db, provider, collection, speechExampleDocuments(examples, defaults), {
    pruneMissing: true,
  });
}

/** 一致则跳过，否则整批重建并清掉旧行。 */
export async function ensureSpeechExamples(
  db: Database,
  provider: EmbeddingProvider,
  collection: string,
  examples: readonly SpeechExample[],
  defaults: Pick<RagDocumentInput, "source" | "docType"> = {},
): Promise<KnowledgeSyncResult> {
  return withCollectionLock(collection, async () => {
    const report = await checkSpeechExamples(db, collection, examples, provider.model);
    if (report.inSync) {
      return {
        collection,
        action: "skipped",
        written: 0,
        removed: 0,
        count: report.count,
      };
    }
    const indexed = await indexSpeechExamples(db, provider, collection, examples, defaults);
    return {
      collection,
      action: "indexed",
      written: indexed.written,
      removed: indexed.removed,
      count: await countCollection(db, collection),
    };
  });
}

/** 一致则跳过，否则整批同步并清掉旧行；判定与 `rag check` 同口径。 */
export async function ensureKnowledgeBase(
  db: Database,
  provider: EmbeddingProvider,
  collection: string,
  knowledgeBase: KnowledgeBase,
  defaults: Pick<RagDocumentInput, "source" | "docType"> = {},
): Promise<KnowledgeSyncResult> {
  return withCollectionLock(collection, async () => {
    const report = await checkCollection(db, collection, knowledgeBase, provider.model);
    if (report.inSync) {
      return {
        collection,
        action: "skipped",
        written: 0,
        removed: 0,
        count: report.count,
      };
    }
    const indexed = await indexKnowledgeBase(db, provider, collection, knowledgeBase, defaults);
    return {
      collection,
      action: "indexed",
      written: indexed.written,
      removed: indexed.removed,
      count: await countCollection(db, collection),
    };
  });
}
