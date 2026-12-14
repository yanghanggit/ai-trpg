/**
 * DeepSeek 绑定入口：把 `llm.agentLoop` 绑定到默认的 `DEEPSEEK_SERVICE`。
 *
 * 编排逻辑在 `llm/agent-loop.ts`（provider 无关）；「用哪个 provider」只在这里
 * 决定一次。测试可以通过 `service` 注入替身，避免真的发 HTTP。
 */

import {
  type AgentLoopInput,
  type AgentLoopOptions,
  AgentLoopResult,
  type AgentLoopRound,
  agentLoop as runAgentLoop,
} from "../llm/agent-loop";
import type { ChatCompletionService } from "../llm/protocol";
import { DEEPSEEK_SERVICE } from "./client";

export type DeepSeekAgentLoopInput = Omit<AgentLoopInput, "service"> & {
  service?: ChatCompletionService;
};

export { AgentLoopResult, type AgentLoopRound };

export async function agentLoop(
  input: DeepSeekAgentLoopInput,
  options: AgentLoopOptions = {},
): Promise<AgentLoopResult> {
  const { service = DEEPSEEK_SERVICE, ...loopInput } = input;
  return runAgentLoop({ ...loopInput, service }, options);
}
