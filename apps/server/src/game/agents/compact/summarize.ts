import type { ChatCompletionService } from "../../../llm/protocol";
import { ChatCompletionRequest, type ChatMessage } from "../../../llm/types";
import { GameError } from "../../errors";
import type { WorldState } from "../../kernel/world-state";
import { isKnowledgeRecallKind } from "../../memory/knowledge-recall";
import type { MemoryOwnerRef } from "../../memory/owner";
import { isSpeechExampleKind } from "../../memory/speech-examples";
import { buildCompactionInput, buildCompactSystemPrompt, type CompactionEntry } from "./prompt";

/**
 * 跑一次压缩推理：输入是本局记忆的规范化条目，输出是一段连续的私有记忆正文。
 *
 * system 消息是宪法，不参与压缩。
 */

const SPEAKER_OF = {
  human: "memory",
  ai: "model",
  tool: "tool",
} as const;

/** 把长期记忆条目规范化成压缩输入：只留角色、正文与工具调用，丢掉持久化元数据。 */
function toCompactionEntries(messages: readonly ChatMessage[]): CompactionEntry[] {
  const entries: CompactionEntry[] = [];
  for (const message of messages) {
    if (message.type === "system") {
      continue;
    }
    if (
      isKnowledgeRecallKind(message.metadata?.kind) ||
      isSpeechExampleKind(message.metadata?.kind)
    ) {
      continue;
    }
    if (message.type === "ai") {
      entries.push({
        speaker: SPEAKER_OF[message.type],
        content: message.content,
        ...(message.toolCalls === undefined ? {} : { toolCalls: message.toolCalls }),
      });
    } else if (message.type === "tool") {
      entries.push({
        speaker: SPEAKER_OF[message.type],
        content: message.content,
        toolCallId: message.toolCallId,
      });
    } else {
      entries.push({ speaker: SPEAKER_OF[message.type], content: message.content });
    }
  }
  return entries;
}

export async function summarizeMemory(
  owner: MemoryOwnerRef,
  messages: readonly ChatMessage[],
  service: ChatCompletionService,
  world: WorldState,
): Promise<string> {
  const entries = toCompactionEntries(messages);
  if (entries.every((entry) => entry.content.trim().length === 0)) {
    throw new GameError("invalid_action", `没有可压缩记忆: ${owner.name}`);
  }
  const result = await service.complete(
    new ChatCompletionRequest({
      site: "compact",
      label: `compact:${owner.ownerType}:${owner.name}`,
      inputMessage: buildCompactionInput({
        owner: { name: owner.name, ownerType: owner.ownerType },
        entries,
      }),
      messages: [{ type: "system", content: buildCompactSystemPrompt(world, owner.ownerType) }],
    }),
  );
  if (result.error) {
    throw new GameError("invalid_state", `记忆压缩请求失败: ${result.error.message}`);
  }
  const summary = result.content.trim();
  if (summary.length === 0) {
    throw new GameError("invalid_state", `记忆压缩返回空摘要: ${owner.name}`);
  }
  return summary;
}
