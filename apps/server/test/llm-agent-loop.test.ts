import { describe, expect, it } from "vitest";
import { type AgentLoopInput, agentLoop, LOOP_END_ATTR, LOOP_ID_ATTR } from "../src/llm/agent-loop";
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
    name: "loop",
    inputMessage: "ping",
    messages: [systemMessage()],
    tools: [],
    handlers: {},
    service,
    ...overrides,
  };
}

describe("agentLoop", () => {
  it("每次迭代开始时上报一次（进度只靠这个钩子）", async () => {
    const iterations: [number, number][] = [];
    const { service } = scriptedService((request, index) =>
      index === 0
        ? completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("get_weather", { city: "北京" })],
          })
        : completion(request, { content: "北京晴" }),
    );

    await agentLoop(
      baseInput(service, {
        name: "weather",
        inputMessage: "北京天气怎么样？",
        tools: [weatherTool],
        handlers: { get_weather: () => "晴" },
      }),
      {
        maxIterations: 3,
        onIteration: (iteration, total) => {
          iterations.push([iteration, total]);
        },
      },
    );

    expect(iterations).toEqual([
      [1, 3],
      [2, 3],
    ]);
  });

  it("执行工具、回填 ToolMessage，并记录 loop 边界", async () => {
    let receivedArgs: Record<string, unknown> | undefined;
    const { calls, service } = scriptedService((request, index) =>
      index === 0
        ? completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("get_weather", { city: "北京" })],
          })
        : completion(request, { content: "北京晴，25°C" }),
    );
    const messages: ChatMessage[] = [systemMessage()];

    const result = await agentLoop(
      baseInput(service, {
        name: "weather",
        inputMessage: "北京天气怎么样？",
        messages,
        tools: [weatherTool],
        handlers: {
          get_weather: (args) => {
            receivedArgs = args;
            return "25°C 晴";
          },
        },
      }),
      { loopId: "loop-1" },
    );

    expect(result.ok).toBe(true);
    expect(receivedArgs).toEqual({ city: "北京" });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.inputMessage).toBe("");
    expect(calls[1]?.messages.some((message) => message.type === "tool")).toBe(true);
    expect(messages.map((message) => message.type)).toEqual([
      "system",
      "human",
      "ai",
      "tool",
      "ai",
    ]);
    expect(messages[3]).toMatchObject({
      type: "tool",
      content: "25°C 晴",
      toolCallId: "call-1",
    });
    expect(result.startMessage?.metadata?.[LOOP_ID_ATTR]).toBe("loop-1");
    expect(messages.at(-1)?.metadata?.[LOOP_END_ATTR]).toBe("loop-1");
    expect(result.iterations).toHaveLength(2);
    expect(result.iterations[0]?.appended.map((message) => message.type)).toEqual([
      "human",
      "ai",
      "tool",
    ]);
  });

  it("onStop 默认按 stop 正常结束", async () => {
    const { calls, service } = scriptedService((request) => completion(request, { content: "ok" }));

    const result = await agentLoop(baseInput(service));

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("onStop 返回 retry 时注入 human 消息继续下一次迭代", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index === 0
        ? completion(request, { content: "我直接回答" })
        : completion(request, { content: "这次收尾了" }),
    );
    let stops = 0;

    const result = await agentLoop(
      baseInput(service, {
        messages: [systemMessage()],
        tools: [weatherTool],
        handlers: { get_weather: () => "晴" },
      }),
      {
        onStop: () => {
          stops += 1;
          return stops === 1 ? { action: "retry", message: "请调用工具" } : { action: "done" };
        },
      },
    );

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    const retried = calls[1]?.messages.some(
      (message) => message.type === "human" && message.content === "请调用工具",
    );
    expect(retried).toBe(true);
  });

  it("onStop 返回 fail 时中止", async () => {
    const { calls, service } = scriptedService((request) => completion(request, { content: "no" }));

    const result = await agentLoop(baseInput(service), {
      onStop: () => ({ action: "fail" }),
    });

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("onToolResults 返回 done 时结束循环", async () => {
    const { calls, service } = scriptedService((request) =>
      completion(request, {
        finishReason: "tool_calls",
        toolCalls: [toolCall("submit_result", { result: "ok" })],
      }),
    );

    const result = await agentLoop(
      baseInput(service, {
        tools: [submitTool],
        handlers: { submit_result: () => "submitted" },
      }),
      {
        onToolResults: ({ outcomes }) =>
          outcomes.some((outcome) => outcome.succeeded && outcome.name === "submit_result")
            ? "done"
            : "continue",
      },
    );

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("达到最大迭代次数时返回失败", async () => {
    const { calls, service } = scriptedService((request) =>
      completion(request, {
        finishReason: "tool_calls",
        toolCalls: [toolCall("get_weather", { city: "北京" })],
      }),
    );

    const result = await agentLoop(
      baseInput(service, {
        name: "max-iterations",
        inputMessage: "查天气",
        tools: [weatherTool],
        handlers: { get_weather: () => "25°C" },
      }),
      { maxIterations: 2 },
    );

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(2);
    expect(result.iterations).toHaveLength(2);
  });

  it("beforeIteration 可覆盖本次迭代 prompt 与 toolChoice", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index === 0
        ? completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("get_weather", { city: "北京" })],
          })
        : completion(request, { content: "done" }),
    );
    const messages: ChatMessage[] = [systemMessage()];

    await agentLoop(
      baseInput(service, {
        messages,
        tools: [weatherTool],
        handlers: { get_weather: () => "25°C" },
      }),
      {
        maxIterations: 2,
        beforeIteration: ({ iteration, prompt }) =>
          iteration === 2 ? { prompt: "最后一次机会", toolChoice: "required" } : { prompt },
      },
    );

    expect(calls[0]?.inputMessage).toBe("ping");
    expect(calls[1]?.inputMessage).toBe("最后一次机会");
    expect(calls[1]?.toolChoice).toBe("required");
    // 最后一次迭代的临时 prompt 不进消息历史。
    expect(messages.some((message) => message.content === "最后一次机会")).toBe(false);
  });

  it("ephemeralPrompt 只拼在当次请求上，不写入消息历史", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index < 2
        ? completion(request, {
            finishReason: "tool_calls",
            toolCalls: [toolCall("get_weather", { city: "北京" }, `call-${index}`)],
          })
        : completion(request, { content: "done" }),
    );
    const messages: ChatMessage[] = [systemMessage()];

    await agentLoop(
      baseInput(service, {
        messages,
        tools: [weatherTool],
        handlers: { get_weather: () => "25°C" },
      }),
      {
        maxIterations: 3,
        beforeIteration: ({ prompt }) => ({
          prompt,
          ephemeralPrompt: "临时进度",
        }),
      },
    );

    expect(calls[0]?.inputMessage).toBe("ping\n\n临时进度");
    expect(calls[1]?.inputMessage).toBe("临时进度");
    expect(calls[2]?.inputMessage).toBe("临时进度");
    // 历史里保留原始输入，但不累积临时提示。
    expect(messages.filter((message) => message.content.includes("临时进度"))).toHaveLength(0);
    expect(messages.some((message) => message.type === "human" && message.content === "ping")).toBe(
      true,
    );
  });

  it("未知工具与 handler 异常都会写回 ToolMessage，循环可继续", async () => {
    const { service } = scriptedService((request, index) => {
      if (index === 0) {
        return completion(request, {
          finishReason: "tool_calls",
          toolCalls: [
            toolCall("unknown_tool", {}),
            toolCall("get_weather", { city: "北京" }, "call-2"),
          ],
        });
      }
      return completion(request, { content: "done" });
    });
    const messages: ChatMessage[] = [systemMessage()];

    const result = await agentLoop(
      baseInput(service, {
        name: "tool-errors",
        inputMessage: "试试工具",
        messages,
        tools: [weatherTool],
        handlers: {
          get_weather: () => {
            throw new Error("weather service down");
          },
        },
      }),
    );

    expect(result.ok).toBe(true);
    const toolMessages = messages.filter((message) => message.type === "tool");
    expect(toolMessages).toHaveLength(2);
    expect(toolMessages[0]?.content).toContain("未知工具");
    expect(toolMessages[1]?.content).toContain("工具执行失败");
  });

  it("mutateMessages=false 时在浅拷贝上工作", async () => {
    const original: ChatMessage[] = [systemMessage()];
    const { service } = scriptedService((request) => completion(request, { content: "hi" }));

    const result = await agentLoop(baseInput(service, { messages: original }), {
      mutateMessages: false,
    });

    expect(result.ok).toBe(true);
    expect(original).toHaveLength(1);
    expect(result.messages).toHaveLength(3);
    expect(result.messages).not.toBe(original);
  });

  it("单次迭代通讯失败后继续下一次迭代", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index === 0
        ? new ChatCompletionResult({
            request,
            error: new ChatError(request.label, "boom", "timeout"),
          })
        : completion(request, { content: "recovered" }),
    );

    const result = await agentLoop(baseInput(service, { name: "retry" }));

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(result.iterations).toHaveLength(2);
    expect(result.messages.at(-1)?.content).toBe("recovered");
  });

  it("retry 就地重发可重试失败，不占一次迭代", async () => {
    const { calls, service } = scriptedService((request, index) =>
      index < 2
        ? new ChatCompletionResult({
            request,
            error: new ChatError(request.label, "timeout", "timeout"),
          })
        : completion(request, { content: "recovered" }),
    );
    const messages: ChatMessage[] = [systemMessage()];

    const result = await agentLoop(baseInput(service, { messages }), {
      retry: { attempts: 2, delayMs: 0 },
    });

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(result.iterations).toHaveLength(1);
    expect(messages.map((message) => message.type)).toEqual(["system", "human", "ai"]);
  });

  it("不可重试的通讯失败不使用 retry", async () => {
    const { calls, service } = scriptedService(
      (request) =>
        new ChatCompletionResult({
          request,
          error: new ChatError(request.label, "unauthorized", "api", { statusCode: 401 }),
        }),
    );

    const result = await agentLoop(baseInput(service, { name: "non-retryable" }), {
      maxIterations: 1,
      retry: { attempts: 2, delayMs: 0 },
    });

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("重试次数用尽后回到按迭代推进", async () => {
    const { calls, service } = scriptedService(
      (request) =>
        new ChatCompletionResult({
          request,
          error: new ChatError(request.label, "timeout", "timeout"),
        }),
    );

    const result = await agentLoop(baseInput(service, { name: "retry-exhausted" }), {
      maxIterations: 1,
      retry: { attempts: 1, delayMs: 0 },
    });

    expect(result.ok).toBe(false);
    // 1 次首发 + 1 次就地重试；用尽后不再额外重试。
    expect(calls).toHaveLength(2);
    expect(result.iterations).toHaveLength(1);
  });

  it("timeoutMs 透传给每次请求", async () => {
    const { calls, service } = scriptedService((request) => completion(request, { content: "ok" }));

    await agentLoop(baseInput(service, { name: "timeout" }), { timeoutMs: 1_234 });

    expect(calls[0]?.timeoutMs).toBe(1_234);
  });
});
