import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { vectorDocuments } from "../../db/schema";
import type { ChatMessage } from "../../llm/types";
import { SPEECH_EXAMPLE_DOC_TYPE } from "../../rag";
import type { CommunicationKind } from "../kernel/types";
import { MEMORY_KINDS } from "./kinds";

/** hash 是跨回合去重键。 */
export type SelectedSpeechExample = {
  content: string;
  contentHash: string;
  tags?: readonly string[];
};

export type SelectSpeechExampleInput = {
  collection: string;
  actionKind: CommunicationKind;
  messages: readonly ChatMessage[];
  tags?: readonly string[];
};

type SpeechExampleDocument = SelectedSpeechExample & {
  order: number;
  actions?: readonly string[];
};

function parseMetadata(metadata: Record<string, unknown>): {
  order: number;
  tags?: string[];
  actions?: string[];
} {
  const order = typeof metadata.order === "number" ? metadata.order : 0;
  const rawTags = metadata.tags;
  const tags =
    typeof rawTags === "string" && rawTags.trim().length > 0
      ? rawTags
          .split(",")
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0)
      : undefined;
  const rawActions = metadata.actions;
  const actions =
    typeof rawActions === "string" && rawActions.trim().length > 0
      ? rawActions
          .split(",")
          .map((action) => action.trim())
          .filter((action) => action.length > 0)
      : undefined;
  return {
    order,
    ...(tags === undefined ? {} : { tags }),
    ...(actions === undefined ? {} : { actions }),
  };
}

function applicable(example: SpeechExampleDocument, actionKind: CommunicationKind): boolean {
  return example.actions === undefined || example.actions.includes(actionKind);
}

function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase();
}

function tagSet(tags: readonly string[] | undefined): Set<string> {
  return new Set((tags ?? []).map(normalizeTag).filter((tag) => tag.length > 0));
}

function tagScore(example: SpeechExampleDocument, actionTags: ReadonlySet<string>): number {
  if (actionTags.size === 0 || example.tags === undefined) {
    return 0;
  }
  let score = 0;
  for (const tag of tagSet(example.tags)) {
    if (actionTags.has(tag)) {
      score += 1;
    }
  }
  return score;
}

function lastInjectedIndex(messages: readonly ChatMessage[]): Map<string, number> {
  const seen = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.metadata?.kind !== MEMORY_KINDS.speechExample) {
      return;
    }
    const hash = message.metadata.hash;
    if (typeof hash === "string") {
      seen.set(hash, index);
    }
  });
  return seen;
}

/** 确定性选句：动作过滤、标签命中优先，同分按轮转；不经向量检索。 */
export async function selectSpeechExample(
  executor: Pick<Database, "select">,
  input: SelectSpeechExampleInput,
): Promise<SelectedSpeechExample | undefined> {
  const rows = await executor
    .select({
      content: vectorDocuments.content,
      contentHash: vectorDocuments.contentHash,
      metadata: vectorDocuments.metadata,
    })
    .from(vectorDocuments)
    .where(
      and(
        eq(vectorDocuments.collection, input.collection),
        eq(vectorDocuments.docType, SPEECH_EXAMPLE_DOC_TYPE),
      ),
    );
  if (rows.length === 0) {
    return undefined;
  }
  const documents: SpeechExampleDocument[] = rows
    .map((row) => {
      const parsed = parseMetadata(row.metadata ?? {});
      return {
        content: row.content,
        contentHash: row.contentHash,
        order: parsed.order,
        ...(parsed.tags === undefined ? {} : { tags: parsed.tags }),
        ...(parsed.actions === undefined ? {} : { actions: parsed.actions }),
      };
    })
    .sort(
      (left, right) =>
        left.order - right.order || left.contentHash.localeCompare(right.contentHash),
    );

  const specific = documents.filter((document) => applicable(document, input.actionKind));
  const candidates = specific.length > 0 ? specific : documents;
  const actionTags = tagSet(input.tags);
  const ranked = candidates.map((document) => ({
    document,
    score: tagScore(document, actionTags),
  }));
  const bestScore = Math.max(...ranked.map((item) => item.score));
  const pool =
    bestScore > 0
      ? ranked.filter((item) => item.score === bestScore).map((item) => item.document)
      : candidates;
  const seen = lastInjectedIndex(input.messages);
  const unused = pool.find((candidate) => !seen.has(candidate.contentHash));
  const chosen =
    unused ??
    [...pool].sort(
      (left, right) =>
        (seen.get(left.contentHash) ?? -1) - (seen.get(right.contentHash) ?? -1) ||
        left.order - right.order ||
        left.contentHash.localeCompare(right.contentHash),
    )[0];
  if (!chosen) {
    return undefined;
  }
  return {
    content: chosen.content,
    contentHash: chosen.contentHash,
    ...(chosen.tags === undefined ? {} : { tags: chosen.tags }),
  };
}

export function renderSpeechExample(example: SelectedSpeechExample): string {
  const label =
    example.tags === undefined || example.tags.length === 0 ? "" : `（${example.tags.join("、")}）`;
  return `# 语感参考（不是本局事实，不要照抄）\n- ${label}${example.content}`;
}

export function isSpeechExampleKind(kind: unknown): boolean {
  return kind === MEMORY_KINDS.speechExample;
}
