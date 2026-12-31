import { getBufferString } from "../../../llm/messages";
import type { ChatMessage, ToolCall } from "../../../llm/types";
import type { WorldState } from "../../kernel/world-state";
import type { MemoryOwnerType } from "../../memory/types";
import { worldFunctionPrompt } from "../world-function";

/**
 * 压缩的提示词：结构化输入、统一的模型渲染，以及压缩宪法。
 *
 * 压缩结果会成为该主体后续所有回合的长期记忆，所以任务里要写明主体是谁；
 * 宪法在建局时按主体装配好（`worldFunctionPrompt`），这里只按主体取那一份，不再回落。
 */

/** 压缩主体的通用信息：与内容无关。 */
export type CompactionOwner = {
  name: string;
  ownerType: MemoryOwnerType;
};

/** 规范化后的记忆条目：只保留模型需要看的角色与正文，不携带持久化元数据。 */
export type CompactionEntry =
  | { speaker: "memory"; content: string }
  | { speaker: "model"; content: string; toolCalls?: readonly ToolCall[] }
  | { speaker: "tool"; content: string; toolCallId: string };

/** 一次压缩请求的结构化输入：主体 + 规范化条目。 */
export type CompactionInput = {
  owner: CompactionOwner;
  entries: readonly CompactionEntry[];
};

/** 把结构化条目渲染成 Markdown 小节，并把记忆正文的标题压到三级。 */
function renderCompactionEntries(entries: readonly CompactionEntry[]): string {
  const messages: ChatMessage[] = entries.map((entry): ChatMessage => {
    if (entry.speaker === "memory") {
      return { type: "human", content: entry.content };
    }
    if (entry.speaker === "model") {
      return {
        type: "ai",
        content: entry.content,
        ...(entry.toolCalls === undefined ? {} : { toolCalls: [...entry.toolCalls] }),
      };
    }
    return { type: "tool", content: entry.content, toolCallId: entry.toolCallId };
  });
  return getBufferString(messages, { renderToolCalls: true })
    .replace(/^Human: /gm, "### 记忆条目\n\n")
    .replace(/^AI: /gm, "### 模型记录\n\n")
    .replace(/^Tool: /gm, "### 工具结果\n\n")
    .replace(/^(#{1,6})\s+(.+)$/gm, (_, _hashes: string, text: string) => `\n### ${text}\n`)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 通用压缩任务提示词：只消费结构化通用输入，不含任何内容包口径。 */
export function buildCompactionInput(input: CompactionInput): string {
  const transcript = renderCompactionEntries(input.entries);
  return `# 记忆压缩任务

## 记忆主体

- 名称：${input.owner.name}
- 类型：${input.owner.ownerType}

## 待压缩记忆

以下是该主体本局可回忆的私有记忆。

${transcript}

## 输出

把以上记忆压缩成一段连续的私有记忆，只输出压缩后的正文，不要标题、列表或解释。`;
}

/**
 * 记忆压缩的宪法：建局时按记忆主体装配好的完整文本。
 *
 * 三类主体各有一份独立口径，这里按主体直取；缺失由 `worldFunctionPrompt` 报错。
 */
export function buildCompactSystemPrompt(world: WorldState, ownerType: MemoryOwnerType): string {
  return worldFunctionPrompt(world, "compact", ownerType);
}
