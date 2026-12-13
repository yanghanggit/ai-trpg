/**
 * 通用 agentic 循环（provider 无关）。
 *
 * 驱动 LLM 与工具交互，直到 LLM 主动 stop、调用 terminalTools 中任一工具，
 * 或达到最大轮次。循环只依赖 `ChatCompletionService`，provider 由调用方注入。
 */

import { type TraceContext, traceEvent } from "../debug/trace";
import { type Logger, silentLogger } from "../logging";
import type { ChatCompletionService } from "./protocol";
import {
  ChatCompletionRequest,
  type ChatCompletionResult,
  type ChatMessage,
  type HumanMessage,
  isHumanMessage,
  type MessageMetadata,
  type ToolChoice,
  type ToolDefinition,
} from "./types";

/** loop 边界标记：起点 HumanMessage 带 loopId，本次 loop 最后一条消息带 loopIdEnd。 */
export const LOOP_ID_ATTR = "loopId";
export const LOOP_END_ATTR = "loopIdEnd";

/** 上下文占用比例由 provider 写在 AI 消息的 metadata 上；没有就记 null。 */
function contextUsageRatioOf(completion: ChatCompletionResult): number | null {
  const ratio = completion.aiMessage?.metadata?.contextUsageRatio;
  return typeof ratio === "number" ? ratio : null;
}

/**
 * agent loop 的默认通讯重试次数：只作用于 `retryable` 的传输错误，就地重发同一请求、
 * 不占工具轮次。这是运行参数而非规则——业务按回合强度在调用点覆盖，loop 自身默认 0。
 */
export const DEFAULT_ERROR_RETRIES = 2;

export type ToolHandler = (args: Record<string, unknown>) => unknown | Promise<unknown>;

export type AgentLoopOptions = {
  name: string;
  /** 站点名，随请求进轨迹。 */
  site: string;
  inputMessage: string;
  /** 有状态的消息历史；默认原地追加。 */
  messages: ChatMessage[];
  tools: readonly ToolDefinition[];
  handlers: Readonly<Record<string, ToolHandler>>;
  service: ChatCompletionService;
  mutateMessages?: boolean;
  maxRounds?: number;
  maxTerminalNudges?: number;
  /**
   * 最后一轮的临时提示：拼在本次请求的 inputMessage 上，不进记忆。
   * 用于告诉模型「这是最后一次推理机会」，避免把写动作与终结工具留到不存在的下一轮。
   */
  finalRoundHint?: string;
  toolChoice?: ToolChoice;
  thinking?: boolean;
  terminalTools?: readonly ToolDefinition[];
  /** 单次 completion 的超时；省略时由 provider 决定。 */
  timeoutMs?: number;
  /** 每轮开始叫一次；一轮一次模型调用，这是进度的最细粒度。 */
  onRound?: (round: number, maxRounds: number) => void;
  /**
   * 可重试的通讯失败（`error.retryable`）就地重试的次数；不计入 `maxRounds`，
   * 也不单独记一轮。默认 0，由业务按回合强度决定。
   */
  errorRetries?: number;
  /** 重试退避基数（毫秒）：第 n 次重试前等待 `base * 2^(n-1)`。默认 500。 */
  errorRetryDelayMs?: number;
  inputMetadata?: Readonly<MessageMetadata>;
  loopId?: string;
  logger?: Logger;
  /** 回合轨迹；有值则每次 LLM 调用落一条 llm_call / llm_result。 */
  trace?: TraceContext;
};

export type AgentLoopRound = {
  completion: ChatCompletionResult;
  appended: ChatMessage[];
};

/**
 * loop 失败的可解释原因：取最后一轮 provider 错误的消息。
 *
 * 没有 provider 错误时返回 undefined——那是「模型没按约定提交」这类业务原因，
 * 由调用方补自己的说法，基建不替业务解释。
 */
export function loopErrorReason(loop: AgentLoopResult): string | undefined {
  return loop.rounds
    .flatMap((round) => (round.completion.error ? [round.completion.error.message] : []))
    .at(-1);
}

export class AgentLoopResult {
  readonly success: boolean;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly messages: ChatMessage[];
  readonly rounds: AgentLoopRound[];
  readonly startMessage: HumanMessage | undefined;

  constructor(init: {
    success: boolean;
    startIndex: number;
    endIndex: number;
    messages: ChatMessage[];
    rounds: AgentLoopRound[];
    startMessage?: HumanMessage;
  }) {
    this.success = init.success;
    this.startIndex = init.startIndex;
    this.endIndex = init.endIndex;
    this.messages = init.messages;
    this.rounds = init.rounds;
    this.startMessage = init.startMessage;
  }

  get ok(): boolean {
    return this.success;
  }

  toBoolean(): boolean {
    return this.success;
  }
}

class LoopSpanTracker {
  readonly startIndex: number;
  readonly rounds: AgentLoopRound[] = [];
  private readonly history: ChatMessage[];
  private readonly loopId: string | undefined;
  private startMarked = false;

  constructor(history: ChatMessage[], loopId: string | undefined) {
    this.history = history;
    this.loopId = loopId;
    this.startIndex = history.length;
  }

  appendStartMessage(content: string, metadataInput: Readonly<MessageMetadata> | undefined): void {
    const metadata: MessageMetadata = { ...metadataInput };
    if (this.loopId !== undefined) {
      metadata[LOOP_ID_ATTR] = this.loopId;
      this.startMarked = true;
    }
    this.history.push({ type: "human", content, metadata });
  }

  recordRound(completion: ChatCompletionResult, roundStart: number): void {
    this.rounds.push({
      completion,
      appended: this.history.slice(roundStart),
    });
  }

  markEnd(): void {
    if (this.loopId === undefined || !this.startMarked || this.history.length <= this.startIndex) {
      return;
    }
    const last = this.history.at(-1);
    if (last) {
      last.metadata = { ...last.metadata, [LOOP_END_ATTR]: this.loopId };
    }
  }

  buildResult(success: boolean): AgentLoopResult {
    this.markEnd();
    const candidate = this.history[this.startIndex];
    return new AgentLoopResult({
      success,
      startIndex: this.startIndex,
      endIndex: this.history.length,
      messages: this.history,
      rounds: this.rounds,
      startMessage: candidate && isHumanMessage(candidate) ? candidate : undefined,
    });
  }
}

export function buildTerminalNudge(terminalTools: readonly ToolDefinition[]): string {
  const names = terminalTools.map((tool) => tool.function.name).join("、");
  return `你尚未调用要求的终止工具（${names}）就结束了回复。请勿以普通文本直接作答，必须通过工具调用提交最终结果；如仍需读取或写入数据，请先完成相应工具调用，最后再调用终止工具提交。`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function parseToolArguments(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("工具参数必须是 JSON 对象");
  }
  return parsed as Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 通用 agentic 循环。
 *
 * 当声明了 terminalTools 时，`finishReason === "stop"` 不再等同于正常结束：
 * 若尚未成功调用任一终止工具，则注入纠偏提示后强制重试（最多 maxTerminalNudges 次）。
 *
 * 通讯失败与纠偏是两套重试：`errorRetries` 只作用于 `retryable` 的传输错误，
 * 就地重发同一请求、不占工具轮次；不可重试的错误仍走原有的“本轮失败、进入下一轮”。
 */
export async function agentLoop(options: AgentLoopOptions): Promise<AgentLoopResult> {
  const {
    name,
    site,
    inputMessage,
    messages,
    tools,
    handlers,
    service,
    mutateMessages = true,
    maxRounds = 5,
    maxTerminalNudges = 2,
    finalRoundHint,
    onRound,
    toolChoice = "auto",
    thinking = false,
    terminalTools = [],
    inputMetadata,
    loopId,
    logger = silentLogger,
    trace,
    timeoutMs,
    errorRetries = 0,
    errorRetryDelayMs = 500,
  } = options;

  if (!Number.isInteger(maxRounds) || maxRounds < 1) {
    throw new RangeError("maxRounds 必须为 >= 1 的整数");
  }
  if (!Number.isInteger(maxTerminalNudges) || maxTerminalNudges < 0) {
    throw new RangeError("maxTerminalNudges 必须为 >= 0 的整数");
  }
  if (!Number.isInteger(errorRetries) || errorRetries < 0) {
    throw new RangeError("errorRetries 必须为 >= 0 的整数");
  }
  if (!Number.isFinite(errorRetryDelayMs) || errorRetryDelayMs < 0) {
    throw new RangeError("errorRetryDelayMs 必须为 >= 0 的数字");
  }

  const history: ChatMessage[] = mutateMessages ? messages : [...messages];
  let currentPrompt = inputMessage;
  const terminalToolNames = new Set(terminalTools.map((tool) => tool.function.name));
  let nudgeCount = 0;
  const tracker = new LoopSpanTracker(history, loopId);

  try {
    for (let round = 1; round <= maxRounds; round += 1) {
      logger.debug(`[agent_loop:${name}] 第 ${round}/${maxRounds} 轮`);
      onRound?.(round, maxRounds);
      if (round === maxRounds && finalRoundHint) {
        currentPrompt =
          currentPrompt.length > 0 ? `${currentPrompt}\n\n${finalRoundHint}` : finalRoundHint;
      }
      const roundStart = history.length;

      const request = new ChatCompletionRequest({
        label: name,
        site,
        inputMessage: currentPrompt,
        messages: history,
        tools,
        toolChoice: nudgeCount > 0 ? "required" : toolChoice,
        thinking,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      });

      let completion: ChatCompletionResult;
      for (let attempt = 1; ; attempt += 1) {
        const attemptMark = attempt > 1 ? { attempt } : {};

        await traceEvent(trace, {
          event: "llm_call",
          round,
          ...attemptMark,
          ...(loopId === undefined ? {} : { loopId }),
          label: name,
          site,
          settings: {
            model: request.model ?? null,
            thinking: request.thinking,
            toolChoice: request.toolChoice ?? "auto",
            reasoningEffort: request.reasoningEffort ?? null,
            temperature: request.temperature ?? null,
            maxTokens: request.maxTokens ?? null,
          },
          tools: request.tools,
          inputMessage: currentPrompt,
          messages: history,
        });

        completion = await service.complete(request);

        await traceEvent(trace, {
          event: "llm_result",
          round,
          ...attemptMark,
          ...(loopId === undefined ? {} : { loopId }),
          label: name,
          finishReason: completion.finishReason,
          content: completion.content,
          contextUsageRatio: contextUsageRatioOf(completion),
          elapsedMs: completion.elapsedMs,
          usage: completion.usage,
          ...(completion.error
            ? {
                error: {
                  kind: completion.error.kind,
                  message: completion.error.message,
                  retryable: completion.error.retryable,
                },
              }
            : {
                reasoningContent: completion.reasoningContent,
                toolCalls: completion.toolCalls,
              }),
        });

        if (!completion.error?.retryable || attempt > errorRetries) {
          break;
        }

        const delayMs = errorRetryDelayMs * 2 ** (attempt - 1);
        logger.warn(
          `[agent_loop:${name}] 第 ${round} 轮第 ${attempt} 次请求失败（${completion.error.kind}），${delayMs}ms 后就地重试`,
        );
        await sleep(delayMs);
      }

      if (completion.error) {
        logger.error(
          `[agent_loop:${name}] LLM 请求失败，第 ${round} 轮，中止本轮: ${completion.error.message}`,
        );
        tracker.recordRound(completion, roundStart);
        continue;
      }

      if (currentPrompt.length > 0) {
        // 最后一轮的提示只服务这一次请求：之后没有下一轮会用到，也不该留进记忆。
        if (round < maxRounds) {
          tracker.appendStartMessage(currentPrompt, inputMetadata);
        }
        currentPrompt = "";
      }

      const aiMessage = completion.aiMessage;
      if (!aiMessage) {
        logger.error(`[agent_loop:${name}] LLM 回复消息为空，中止`);
        tracker.recordRound(completion, roundStart);
        return tracker.buildResult(false);
      }

      history.push(aiMessage);

      if (completion.finishReason === "stop") {
        if (terminalToolNames.size === 0) {
          logger.debug(`[agent_loop:${name}] LLM stop，第 ${round} 轮`);
          tracker.recordRound(completion, roundStart);
          return tracker.buildResult(true);
        }

        nudgeCount += 1;
        if (nudgeCount > maxTerminalNudges) {
          logger.error(
            `[agent_loop:${name}] LLM 连续 ${maxTerminalNudges} 次未调用终止工具即停止，中止`,
          );
          tracker.recordRound(completion, roundStart);
          return tracker.buildResult(false);
        }

        logger.warn(
          `[agent_loop:${name}] LLM 未调用终止工具即 stop，注入纠偏提示重试（第 ${nudgeCount}/${maxTerminalNudges} 次）`,
        );
        history.push({ type: "human", content: buildTerminalNudge(terminalTools) });
        tracker.recordRound(completion, roundStart);
        continue;
      }

      if (completion.finishReason !== "tool_calls" || completion.toolCalls.length === 0) {
        logger.error(
          `[agent_loop:${name}] 意外的 finishReason=${JSON.stringify(completion.finishReason)}，中止`,
        );
        tracker.recordRound(completion, roundStart);
        return tracker.buildResult(false);
      }

      let terminalSeen = false;
      let terminalName: string | undefined;

      for (const toolCall of completion.toolCalls) {
        const handler = handlers[toolCall.function.name];
        let toolOutput: string;
        let succeeded = false;

        if (!handler) {
          logger.warn(`[agent_loop:${name}] 未知工具: ${JSON.stringify(toolCall.function.name)}`);
          toolOutput = `错误：未知工具 ${JSON.stringify(toolCall.function.name)}`;
        } else {
          try {
            const args = parseToolArguments(toolCall.function.arguments);
            const rawResult = await handler(args);
            toolOutput = rawResult === undefined || rawResult === null ? "" : String(rawResult);
            succeeded = true;
          } catch (error) {
            logger.error(
              `[agent_loop:${name}] 工具 ${JSON.stringify(toolCall.function.name)} 执行失败: ${errorMessage(error)}\n  raw arguments: ${JSON.stringify(toolCall.function.arguments)}`,
            );
            toolOutput = `错误：工具执行失败 ${errorMessage(error)}`;
          }
        }

        history.push({ type: "tool", content: toolOutput, toolCallId: toolCall.id });

        if (succeeded && terminalToolNames.has(toolCall.function.name)) {
          terminalSeen = true;
          terminalName = toolCall.function.name;
        }
      }

      tracker.recordRound(completion, roundStart);

      if (terminalSeen) {
        logger.debug(
          `[agent_loop:${name}] 终止工具 ${JSON.stringify(terminalName)} 已执行，结束循环`,
        );
        return tracker.buildResult(true);
      }
    }

    logger.error(`[agent_loop:${name}] 达到最大轮次限制 ${maxRounds}，中止`);
    return tracker.buildResult(false);
  } finally {
    // 异常 / 取消路径也补打终点标记，避免留下悬空起点。
    tracker.markEnd();
  }
}
