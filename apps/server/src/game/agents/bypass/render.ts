import { randomUUID } from "node:crypto";
import { loopErrorReason } from "../../../llm/agent-loop";
import type { ChatCompletionService } from "../../../llm/protocol";
import { GameError } from "../../errors";
import { runTurnLoop } from "../turn-loop/turn";
import type { MemoryTarget } from "./target";
import type { MemoryRenderCall, MemoryRenderOptions, MemoryRenderResult } from "./types";

/**
 * 一次旁路推理：借当事人的记忆跑一次，只认一个终止工具。
 *
 * 记忆原样带走——system prompt 就是它的宪法，所以这里不再携带任何设定。
 * `mutateMessages: false`：本次推理的迭代与工具调用都留在副本里，不进 memory。
 * 产物怎么落账不在这里：本函数只把提交的值交回调用方。
 */
export async function renderWithMemory<T>(
  target: MemoryTarget,
  call: MemoryRenderCall<T>,
  service: ChatCompletionService,
  options: MemoryRenderOptions = {},
): Promise<MemoryRenderResult<T>> {
  let submitted: T | null = null;

  const loop = await runTurnLoop(
    {
      site: "bypass",
      name: target.actor.name,
      inputMessage: call.inputMessage,
      messages: target.memory.messages,
      tools: [call.tool],
      handlers: {
        [call.tool.function.name]: (args) => {
          if (submitted !== null) {
            throw new GameError("invalid_action", `${call.label}已提交`);
          }
          submitted = call.parse(args);
          return `${call.label}已提交`;
        },
      },
      service,
    },
    [call.tool],
    {
      mutateMessages: false,
      maxIterations: call.maxIterations,
      loopId: randomUUID(),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.trace ? { trace: options.trace } : {}),
    },
  );

  if (!loop.success) {
    return { value: null, reason: loopErrorReason(loop) ?? "推理未完成" };
  }
  return submitted === null
    ? { value: null, reason: `模型未调用 ${call.tool.function.name} 提交${call.label}` }
    : { value: submitted };
}
