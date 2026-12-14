import type { TraceContext } from "../../../debug/trace";
import type { agentLoop } from "../../../llm/agent-loop";
import type { ToolDefinition } from "../../../llm/types";

export type MemoryRenderOptions = {
  logger?: Parameters<typeof agentLoop>[0]["logger"];
  /** 所属回合的轨迹；有值则把这次推理并入该回合。 */
  trace?: TraceContext;
  /** 轮数预算；省略时由任务自己的默认值决定。 */
  maxRounds?: number;
};

/**
 * 一次旁路推理要做什么：本轮看什么、用哪个终止工具、提交怎么校验。
 *
 * 协议文本（重复提交、没提交）按 `label` 统一拼，调用方只给中文名。
 */
export type MemoryRenderCall<T> = {
  inputMessage: string;
  maxRounds: number;
  /** 这一轮唯一的终止工具。 */
  tool: ToolDefinition;
  /** 工具参数的校验与转换；不合法就抛 `GameError`。 */
  parse: (args: Record<string, unknown>) => T;
  /** 中文名，用于失败原因与工具回执。 */
  label: string;
};

/** 旁路的产出：提交的值，或没生成时的原因。 */
export type MemoryRenderResult<T> = {
  value: T | null;
  reason?: string;
};
