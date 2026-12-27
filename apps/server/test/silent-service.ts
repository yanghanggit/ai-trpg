import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";

/** 交不出任何工具调用：回合末的推断一律留缺口，给只看落账的用例用。 */
export class SilentService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "" },
      finishReason: "stop",
      toolCalls: [],
    });
  }
}

export const silentService = new SilentService();
