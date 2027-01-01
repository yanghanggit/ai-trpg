/**
 * 通用 agentic 循环（provider 无关）。
 *
 * 循环只管机制：逐次迭代发请求、维护消息历史、执行工具、通讯重试与落轨迹。
 * 何时算完成、stop 后要不要纠偏，由调用方通过策略钩子决定；provider 由调用方注入。
 */

import { type Logger, silentLogger } from "../logging";
import { type TraceContext, traceEvent } from "../var-files/trace";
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

export type ToolHandler = (args: Record<string, unknown>) => unknown | Promise<unknown>;

export type AgentLoopInput = {
  name: string;
  /** 站点名，随请求进轨迹。 */
  site: string;
  inputMessage: string;
  /** 有状态的消息历史；默认原地追加。 */
  messages: ChatMessage[];
  tools: readonly ToolDefinition[];
  handlers: Readonly<Record<string, ToolHandler>>;
  service: ChatCompletionService;
};

export type AgentLoopIterationContext = {
  iteration: number;
  maxIterations: number;
};

/** 每次迭代请求前的覆盖项；省略的字段沿用 loop 的当前值。 */
export type AgentLoopIterationPlan = {
  prompt?: string;
  /** 仅拼在本次请求上、不写入历史的临时提示。 */
  ephemeralPrompt?: string;
  toolChoice?: ToolChoice;
  /** 本次请求的工具表覆盖项；省略时沿用 loop 的全表。 */
  tools?: readonly ToolDefinition[];
};

export type AgentLoopStopDecision =
  | { action: "done" }
  | { action: "fail" }
  | { action: "retry"; message: string };

export type AgentLoopToolOutcome = {
  name: string;
  succeeded: boolean;
};

export type AgentLoopOptions = {
  mutateMessages?: boolean;
  maxIterations?: number;
  toolChoice?: ToolChoice;
  thinking?: boolean;
  /** 单次 completion 的超时；省略时由 provider 决定。 */
  timeoutMs?: number;
  /** 可重试的通讯失败就地重发：不计入 `maxIterations`，也不单独记一次迭代。 */
  retry?: {
    /** 默认 0。 */
    attempts?: number;
    /** 退避基数（毫秒）：第 n 次重试前等待 `delayMs * 2^(n-1)`，默认 500。 */
    delayMs?: number;
  };
  /** 每次迭代开始叫一次；一次迭代一次模型调用，这是进度的最细粒度。 */
  onIteration?: (iteration: number, maxIterations: number) => void;
  /** 每次迭代请求前调用，可覆盖本次请求的 prompt 与 toolChoice。 */
  beforeIteration?: (
    context: AgentLoopIterationContext & { prompt: string },
  ) => AgentLoopIterationPlan | undefined;
  /** `finishReason === "stop"` 且无工具调用时调用；默认 `done`。 */
  onStop?: (context: AgentLoopIterationContext) => AgentLoopStopDecision;
  /** 一批工具调用执行完后调用；默认 `continue`。 */
  onToolResults?: (
    context: AgentLoopIterationContext & { outcomes: readonly AgentLoopToolOutcome[] },
  ) => "done" | "continue";
  inputMetadata?: Readonly<MessageMetadata>;
  loopId?: string;
  logger?: Logger;
  /** 回合轨迹；有值则每次 LLM 调用落一条 llm_call / llm_result。 */
  trace?: TraceContext;
};

export type AgentLoopIteration = {
  completion: ChatCompletionResult;
  appended: ChatMessage[];
};

/**
 * loop 失败的可解释原因：取最后一次迭代 provider 错误的消息。
 *
 * 没有 provider 错误时返回 undefined——那是「模型没按约定提交」这类业务原因，
 * 由调用方补自己的说法，基建不替业务解释。
 */
export function loopErrorReason(loop: AgentLoopResult): string | undefined {
  return loop.iterations
    .flatMap((iteration) =>
      iteration.completion.error ? [iteration.completion.error.message] : [],
    )
    .at(-1);
}

export class AgentLoopResult {
  readonly success: boolean;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly messages: ChatMessage[];
  readonly iterations: AgentLoopIteration[];
  readonly startMessage: HumanMessage | undefined;

  constructor(init: {
    success: boolean;
    startIndex: number;
    endIndex: number;
    messages: ChatMessage[];
    iterations: AgentLoopIteration[];
    startMessage?: HumanMessage;
  }) {
    this.success = init.success;
    this.startIndex = init.startIndex;
    this.endIndex = init.endIndex;
    this.messages = init.messages;
    this.iterations = init.iterations;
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
  readonly iterations: AgentLoopIteration[] = [];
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

  recordIteration(completion: ChatCompletionResult, iterationStart: number): void {
    this.iterations.push({
      completion,
      appended: this.history.slice(iterationStart),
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
      iterations: this.iterations,
      startMessage: candidate && isHumanMessage(candidate) ? candidate : undefined,
    });
  }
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

export async function agentLoop(
  input: AgentLoopInput,
  options: AgentLoopOptions = {},
): Promise<AgentLoopResult> {
  const { name, site, inputMessage, messages, tools, handlers, service } = input;
  const {
    mutateMessages = true,
    maxIterations = 5,
    toolChoice = "auto",
    thinking = false,
    timeoutMs,
    retry,
    onIteration,
    beforeIteration,
    onStop,
    onToolResults,
    inputMetadata,
    loopId,
    logger = silentLogger,
    trace,
  } = options;
  const retryAttempts = retry?.attempts ?? 0;
  const retryDelayMs = retry?.delayMs ?? 500;

  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError("maxIterations 必须为 >= 1 的整数");
  }
  if (!Number.isInteger(retryAttempts) || retryAttempts < 0) {
    throw new RangeError("retry.attempts 必须为 >= 0 的整数");
  }
  if (!Number.isFinite(retryDelayMs) || retryDelayMs < 0) {
    throw new RangeError("retry.delayMs 必须为 >= 0 的数字");
  }

  const history: ChatMessage[] = mutateMessages ? messages : [...messages];
  let currentPrompt = inputMessage;
  const tracker = new LoopSpanTracker(history, loopId);

  try {
    for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
      logger.debug(`[agent_loop:${name}] 第 ${iteration}/${maxIterations} 次推理`);
      onIteration?.(iteration, maxIterations);
      const plan = beforeIteration?.({ iteration, maxIterations, prompt: currentPrompt });
      const prompt = plan?.prompt ?? currentPrompt;
      const ephemeralPrompt = plan?.ephemeralPrompt ?? "";
      const requestPrompt =
        ephemeralPrompt.length === 0
          ? prompt
          : prompt.length > 0
            ? `${prompt}\n\n${ephemeralPrompt}`
            : ephemeralPrompt;
      const iterationToolChoice = plan?.toolChoice ?? toolChoice;
      const iterationTools = plan?.tools ?? tools;
      const iterationStart = history.length;

      const request = new ChatCompletionRequest({
        label: name,
        site,
        inputMessage: requestPrompt,
        messages: history,
        tools: iterationTools,
        toolChoice: iterationToolChoice,
        thinking,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      });

      let completion: ChatCompletionResult;
      for (let attempt = 1; ; attempt += 1) {
        const attemptMark = attempt > 1 ? { attempt } : {};

        await traceEvent(trace, {
          event: "llm_call",
          iteration,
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
          inputMessage: requestPrompt,
          messages: history,
        });

        completion = await service.complete(request);

        await traceEvent(trace, {
          event: "llm_result",
          iteration,
          ...attemptMark,
          ...(loopId === undefined ? {} : { loopId }),
          label: name,
          finishReason: completion.finishReason,
          content: completion.content,
          contextUsageRatio: contextUsageRatioOf(completion),
          elapsedMs: completion.elapsedMs,
          ...(completion.queuedMs > 0 ? { queuedMs: completion.queuedMs } : {}),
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

        if (!completion.error?.retryable || attempt > retryAttempts) {
          break;
        }

        const delayMs = retryDelayMs * 2 ** (attempt - 1);
        logger.warn(
          `[agent_loop:${name}] 第 ${iteration} 次推理第 ${attempt} 次请求失败（${completion.error.kind}），${delayMs}ms 后就地重试`,
        );
        await sleep(delayMs);
      }

      if (completion.error) {
        logger.error(
          `[agent_loop:${name}] LLM 请求失败，第 ${iteration} 次推理，中止本次迭代: ${completion.error.message}`,
        );
        tracker.recordIteration(completion, iterationStart);
        continue;
      }

      if (prompt.length > 0) {
        // 一次性输入：发送后清空；非最后一次迭代写入历史，供后续迭代保留上下文。
        if (iteration < maxIterations) {
          tracker.appendStartMessage(prompt, inputMetadata);
        }
        currentPrompt = "";
      }

      const aiMessage = completion.aiMessage;
      if (!aiMessage) {
        logger.error(`[agent_loop:${name}] LLM 回复消息为空，中止`);
        tracker.recordIteration(completion, iterationStart);
        return tracker.buildResult(false);
      }

      history.push(aiMessage);

      if (completion.finishReason === "stop") {
        const decision = onStop?.({ iteration, maxIterations }) ?? { action: "done" };
        if (decision.action === "done") {
          logger.debug(`[agent_loop:${name}] LLM stop，第 ${iteration} 次推理`);
          tracker.recordIteration(completion, iterationStart);
          return tracker.buildResult(true);
        }
        if (decision.action === "fail") {
          logger.error(`[agent_loop:${name}] LLM stop 后按策略中止，第 ${iteration} 次推理`);
          tracker.recordIteration(completion, iterationStart);
          return tracker.buildResult(false);
        }
        logger.warn(`[agent_loop:${name}] LLM stop 后按策略注入重试，第 ${iteration} 次推理`);
        history.push({ type: "human", content: decision.message });
        tracker.recordIteration(completion, iterationStart);
        continue;
      }

      if (completion.finishReason !== "tool_calls" || completion.toolCalls.length === 0) {
        logger.error(
          `[agent_loop:${name}] 意外的 finishReason=${JSON.stringify(completion.finishReason)}，中止`,
        );
        tracker.recordIteration(completion, iterationStart);
        return tracker.buildResult(false);
      }

      const outcomes: AgentLoopToolOutcome[] = [];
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
        outcomes.push({ name: toolCall.function.name, succeeded });
      }

      tracker.recordIteration(completion, iterationStart);

      if (onToolResults?.({ iteration, maxIterations, outcomes }) === "done") {
        logger.debug(`[agent_loop:${name}] 第 ${iteration} 次推理工具调用后结束循环`);
        return tracker.buildResult(true);
      }
    }

    logger.error(`[agent_loop:${name}] 达到最大迭代次数限制 ${maxIterations}，中止`);
    return tracker.buildResult(false);
  } finally {
    // 异常 / 取消路径也补打终点标记，避免留下悬空起点。
    tracker.markEnd();
  }
}
