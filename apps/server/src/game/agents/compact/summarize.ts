import type { ChatCompletionService } from "../../../llm/protocol";
import { ChatCompletionRequest, type ChatMessage } from "../../../llm/types";
import { GameError } from "../../errors";
import type { WorldState } from "../../kernel/world-state";
import { isKnowledgeRecallKind } from "../../memory/knowledge-recall";
import type { MemoryOwnerRef } from "../../memory/owner";
import { isSpeechExampleKind } from "../../memory/speech-examples";
import { buildCompactionInput, buildCompactSystemPrompt, renderTranscript } from "./prompt";

/**
 * 跑一次压缩推理：输入是本局记忆的转写，输出是一段连续的私有记忆正文。
 *
 * 第一条 system 不参与压缩（它是宪法），因此转写从第二条开始。
 */

export async function summarizeMemory(
  owner: MemoryOwnerRef,
  messages: readonly ChatMessage[],
  service: ChatCompletionService,
  world: WorldState,
): Promise<string> {
  const transcript = renderTranscript(
    messages
      .slice(1)
      .filter(
        (message) =>
          !isKnowledgeRecallKind(message.metadata?.kind) &&
          !isSpeechExampleKind(message.metadata?.kind),
      ),
  );
  if (transcript.trim().length === 0) {
    throw new GameError("invalid_action", `没有可压缩记忆: ${owner.name}`);
  }
  const result = await service.complete(
    new ChatCompletionRequest({
      site: "compact",
      label: `compact:${owner.ownerType}:${owner.name}`,
      inputMessage: buildCompactionInput(owner, transcript),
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
