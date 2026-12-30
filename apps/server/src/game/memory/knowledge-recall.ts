import type { ChatMessage } from "../../llm/types";
import { MEMORY_KINDS } from "./kinds";

/**
 * 知识检索的持久记载：query 与 recall_self 命中的条目转成 actor 记忆。
 * 只存引擎检索到的原文与分类，不存工具调用轨迹。
 */
export type KnowledgeRecallScope = "world" | "personal";

export type KnowledgeRecallEntry = {
  content: string;
  contentHash: string;
  category: string;
};

export type KnowledgeRecall = {
  scope: KnowledgeRecallScope;
  entries: readonly KnowledgeRecallEntry[];
};

/** 写入 actor memory 的消息正文与 metadata（不含 type）。 */
export type KnowledgeRecallMessage = {
  content: string;
  metadata: Record<string, unknown>;
};

export function knowledgeRecallKind(scope: KnowledgeRecallScope): string {
  return scope === "world"
    ? MEMORY_KINDS.worldKnowledgeRecall
    : MEMORY_KINDS.personalKnowledgeRecall;
}

function scopeOfKind(kind: unknown): KnowledgeRecallScope | undefined {
  if (kind === MEMORY_KINDS.worldKnowledgeRecall) {
    return "world";
  }
  if (kind === MEMORY_KINDS.personalKnowledgeRecall) {
    return "personal";
  }
  return undefined;
}

export function isKnowledgeRecallKind(kind: unknown): boolean {
  return scopeOfKind(kind) !== undefined;
}

export function renderKnowledgeRecall(
  scope: KnowledgeRecallScope,
  entries: readonly KnowledgeRecallEntry[],
): string {
  const heading =
    scope === "world"
      ? "# 世界记载（你查过的；不是当前现场）"
      : "# 个人旧事（你想起的；不代表别人知道）";
  const lines = entries.map((entry) => {
    const label = entry.category.length > 0 ? `（${entry.category}）` : "";
    return `- ${label}${entry.content}`;
  });
  return `${heading}\n${lines.join("\n")}`;
}

/** 已经写进活动记忆的检索条目键，用于跨回合去重。 */
export function existingKnowledgeRecallKeys(messages: readonly ChatMessage[]): Set<string> {
  const keys = new Set<string>();
  for (const message of messages) {
    const metadata = message.metadata;
    const scope = scopeOfKind(metadata?.kind);
    const hashes = metadata?.hashes;
    if (!scope || !Array.isArray(hashes)) {
      continue;
    }
    for (const hash of hashes) {
      if (typeof hash === "string") {
        keys.add(`${scope}:${hash}`);
      }
    }
  }
  return keys;
}

/** 把本回合新增条目按 scope 合成记忆消息；已存在的 hash 与同一批里的重复都会被跳过。 */
export function buildKnowledgeRecallMessages(
  recalls: readonly KnowledgeRecall[],
  knownKeys: Set<string>,
): KnowledgeRecallMessage[] {
  const byScope = new Map<KnowledgeRecallScope, KnowledgeRecallEntry[]>();
  for (const recall of recalls) {
    for (const entry of recall.entries) {
      const key = `${recall.scope}:${entry.contentHash}`;
      if (knownKeys.has(key)) {
        continue;
      }
      knownKeys.add(key);
      const entries = byScope.get(recall.scope) ?? [];
      entries.push(entry);
      byScope.set(recall.scope, entries);
    }
  }
  return [...byScope.entries()].map(([scope, entries]) => ({
    content: renderKnowledgeRecall(scope, entries),
    metadata: {
      kind: knowledgeRecallKind(scope),
      scope,
      hashes: entries.map((entry) => entry.contentHash),
    },
  }));
}
