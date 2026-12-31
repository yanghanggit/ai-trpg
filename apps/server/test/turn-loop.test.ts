import { describe, expect, it } from "vitest";
import { runTurnLoop } from "../src/game/agents/turn-loop/turn";
import type { AgentLoopInput } from "../src/llm/agent-loop";
import { ChatError } from "../src/llm/errors";
import type { ChatCompletionService } from "../src/llm/protocol";
import {
  type ChatCompletionRequest,
  ChatCompletionResult,
  type ChatMessage,
  type ToolCall,
  type ToolDefinition,
} from "../src/llm/types";

const weatherTool: ToolDefinition = {
  type: "function",
  function: {
    name: "get_weather",
    description: "获取指定城市的天气",
    parameters: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    },
  },
};

const submitTool: ToolDefinition = {
  type: "function",
  function: {
    name: "submit_result",
    description: "提交最终结果",
    parameters: {
      type: "object",
      properties: { result: { type: "string" } },
      required: ["result"],
    },
  },
};

function toolCall(name: string, args: Record<string, unknown>, id = "call-1"): ToolCall {
  return {
    id,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

function completion(
  request: ChatCompletionRequest,
  init: { content?: string; finishReason?: string; toolCalls?: ToolCall[] } = {},
): ChatCompletionResult {
  return new ChatCompletionResult({
    request,
    aiMessage: {
      type: "ai",
      content: init.content ?? "",
      ...(init.toolCalls && init.toolCalls.length > 0 ? { toolCalls: init.toolCalls } : {}),
    },
    finishReason: init.finishReason ?? "stop",
    toolCalls: init.toolCalls ?? [],
  });
}

function scriptedService(
  responder: (request: ChatCompletionRequest, callIndex: number) => ChatCompletionResult,
): { calls: ChatCompletionRequest[]; service: ChatCompletionService } {
  const calls: ChatCompletionRequest[] = [];
  return {
    calls,
    service: {
      async complete(request) {
        calls.push(request);
        return responder(request, calls.length - 1);
      },
    },
  };
}

function systemMessage(): ChatMessage {
  return { type: "system", content: "sys" };
}

function baseInput(
  service: ChatCompletionService,
  overrides: Partial<AgentLoopInput> = {},
): AgentLoopInput {
  return {
    site: "test",
    name: "turn",
    inputMessage: "提交结果",
    messages: [systemMessage()],
    tools: [submitTool],
    handlers: { submit_result: () => "submitted" },
    service,
    ...overrides,
  };
}

describe("runTurnLoop", () => {
  it("toolsForIteration 按迭代收窄请求的工具表", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index === 0
        ? completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("get_weather", { city: "苏州" })],
          })
        : completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("submit_result", { result: "ok" }, "call-2")],
          }),
    );

    const result = await runTurnLoop(
      baseInput(service, {
        tools: [weatherTool, submitTool],
        handlers: { get_weather: () => "晴", submit_result: () => "submitted" },
      }),
      [submitTool],
      {
        maxIterations: 3,
        toolsForIteration: ({ iteration }) => (iteration === 1 ? undefined : [submitTool]),
      },
    );

    expect(result.ok).toBe(true);
    expect(calls.map((call) => call.tools?.map((tool) => tool.function.name))).toEqual([
      ["get_weather", "submit_result"],
      ["submit_result"],
    ]);
  });

  it("stop 未调用终止工具时注入纠偏提示并强制 toolChoice", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index === 0
        ? completion(request, { content: "我直接回答" })
        : completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("submit_result", { result: "ok" })],
          }),
    );

    const result = await runTurnLoop(baseInput(service), [submitTool]);

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.toolChoice).toBe("required");
    const nudged = calls[1]?.messages.some(
      (message) => message.type === "human" && message.content.includes("终止工具"),
    );
    expect(nudged).toBe(true);
  });

  it("纠偏次数超过 maxTerminalNudges 即失败", async () => {
    const { calls, service } = scriptedService((request) =>
      completion(request, { content: "still no tool" }),
    );

    const result = await runTurnLoop(baseInput(service), [submitTool], { maxTerminalNudges: 0 });

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("终止工具成功调用即完成", async () => {
    const { calls, service } = scriptedService((request) =>
      completion(request, {
        finishReason: "tool_calls",
        toolCalls: [toolCall("submit_result", { result: "ok" })],
      }),
    );

    const result = await runTurnLoop(baseInput(service), [submitTool]);

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("iterationHint 只拼在当次请求上，每次给当前进度，不进消息历史", async () => {
    const { calls, service } = scriptedService((request) =>
      completion(request, {
        finishReason: "tool_calls",
        toolCalls: [toolCall("get_weather", { city: "北京" })],
      }),
    );
    const messages: ChatMessage[] = [systemMessage()];

    const result = await runTurnLoop(
      baseInput(service, {
        name: "iteration-hint",
        inputMessage: "查天气",
        messages,
        tools: [weatherTool, submitTool],
        handlers: { get_weather: () => "25°C" },
      }),
      [submitTool],
      {
        maxIterations: 3,
        iterationHint: ({ iteration, maxIterations }) => `进度 ${iteration}/${maxIterations}`,
      },
    );

    expect(result.ok).toBe(false);
    expect(calls[0]?.inputMessage).toBe("查天气\n\n进度 1/3");
    expect(calls[1]?.inputMessage).toBe("进度 2/3");
    expect(calls[2]?.inputMessage).toBe("进度 3/3");
    // 提示是临时输入：历史里保留原始输入，但不累积进度提示。
    expect(messages.filter((message) => message.content.includes("进度"))).toHaveLength(0);
    expect(
      messages.some((message) => message.type === "human" && message.content === "查天气"),
    ).toBe(true);
  });

  it("默认按 DEFAULT_ERROR_RETRIES 就地重试可重试失败", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index < 2
        ? new ChatCompletionResult({
            request,
            error: new ChatError(request.label, "timeout", "timeout"),
          })
        : completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("submit_result", { result: "ok" })],
          }),
    );

    const result = await runTurnLoop(baseInput(service), [submitTool], { errorRetryDelayMs: 0 });

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(result.iterations).toHaveLength(1);
  });

  it("errorRetries 覆盖为 0 时不重试", async () => {
    const { calls, service } = scriptedService(
      (request) =>
        new ChatCompletionResult({
          request,
          error: new ChatError(request.label, "timeout", "timeout"),
        }),
    );

    const result = await runTurnLoop(baseInput(service), [submitTool], {
      maxIterations: 1,
      errorRetries: 0,
      errorRetryDelayMs: 0,
    });

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
