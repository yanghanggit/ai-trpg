/**
 * DeepSeek 冒烟测试（会真实调用 API，可能产生费用）。
 *
 * 用法：
 *   pnpm smoke:deepseek                    # 基础用例（含并发限流）
 *   pnpm smoke:deepseek:full               # 额外跑多工具调用与模型矩阵
 *   pnpm smoke:deepseek --list             # 列出全部用例
 *   pnpm smoke:deepseek --only concurrency # 只跑指定用例（逗号分隔）
 *
 * 只读取仓库根目录 `.env`；请求与响应由过程轨迹负责，脚本本身不落盘。
 */

import assert from "node:assert/strict";
import { Command, CommanderError } from "commander";
import { config as loadEnvFile } from "dotenv";
import { z } from "zod";
import { agentLoop } from "../src/deepseek/agent-loop";
import { batchComplete } from "../src/deepseek/batch";
import {
  DEEPSEEK_MODEL_FLASH,
  DEEPSEEK_MODEL_PRO,
  DEFAULT_DEEPSEEK_MAX_CONCURRENCY,
  DeepSeekClient,
  type FetchLike,
} from "../src/deepseek/client";
import { ROOT_ENV_FILE } from "../src/env";
import { getBufferString } from "../src/llm/messages";
import { ChatCompletionRequest, type ChatMessage, type ToolDefinition } from "../src/llm/types";
import { consoleLogger } from "../src/logging";

loadEnvFile({ path: ROOT_ENV_FILE, quiet: true });

const DISPLAY_CODES = new Set(["commander.help", "commander.helpDisplayed", "commander.version"]);

const SYSTEM: ChatMessage = {
  type: "system",
  content: "你是一个有帮助的助手，请用中文回答。",
};

function section(title: string): void {
  console.log(`\n=== ${title} ===`);
}

function printResult(result: {
  content: string;
  reasoningContent: string;
  finishReason: string;
}): void {
  console.log(`finish_reason: ${result.finishReason}`);
  console.log(`回复: ${result.content}`);
  if (result.reasoningContent.length > 0) {
    console.log(`思考: ${result.reasoningContent.slice(0, 120).replace(/\n/g, " ")}...`);
  }
}

const WEATHER_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "get_current_weather",
    description: "获取指定城市的当前天气信息",
    parameters: {
      type: "object",
      properties: {
        city: { type: "string", description: "城市名称，例如 '北京'、'上海'" },
        unit: { type: "string", enum: ["celsius", "fahrenheit"], description: "温度单位" },
      },
      required: ["city"],
    },
  },
};

const WEATHER_DATA: Readonly<Record<string, readonly [string, string]>> = {
  北京: ["25°C", "晴天"],
  上海: ["28°C", "多云"],
  广州: ["32°C", "雷阵雨"],
};

function getCurrentWeather(args: Record<string, unknown>): string {
  const city = typeof args.city === "string" ? args.city : "";
  const unit = typeof args.unit === "string" ? args.unit : "celsius";
  const data = WEATHER_DATA[city] ?? ["20°C", "未知"];
  const [temperature, condition] = data;
  const value = unit === "fahrenheit" ? temperature.replace("°C", "°F") : temperature;
  return `${city}当前天气：${value}，${condition}`;
}

function request(
  label: string,
  inputMessage: string,
  extra: Partial<ConstructorParameters<typeof ChatCompletionRequest>[0]> = {},
): ChatCompletionRequest {
  return new ChatCompletionRequest({
    site: "smoke:deepseek",
    label,
    inputMessage,
    messages: [SYSTEM],
    ...extra,
  });
}

function testGetBufferString(): void {
  section("getBufferString()");
  const text = getBufferString([
    SYSTEM,
    { type: "human", content: "你好，请介绍一下自己。" },
    { type: "ai", content: "你好！我是一个 AI 助手。" },
  ]);
  console.log(text);
}

async function testListModels(client: DeepSeekClient): Promise<void> {
  section("listModels()");
  const models = await client.listModels();
  assert.ok(models.length > 0, "未获取到模型列表");
  console.log(`可用模型（共 ${models.length} 个）：`);
  for (const model of models) {
    console.log(`  - ${model}`);
  }
}

async function testGetBalance(client: DeepSeekClient): Promise<void> {
  section("getBalance()");
  const balance = await client.getBalance();
  assert.ok(balance.is_available === true, "账户不可用或未获取到余额");
  console.log(`账户可用: ${String(balance.is_available)}`);
  const infos = Array.isArray(balance.balance_infos) ? balance.balance_infos : [];
  for (const raw of infos) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const info = raw as Record<string, unknown>;
    console.log(`  货币: ${String(info.currency ?? "")}`);
    console.log(`  总余额: ${String(info.total_balance ?? "")}`);
    console.log(`  赠送余额: ${String(info.granted_balance ?? "")}`);
    console.log(`  充值余额: ${String(info.topped_up_balance ?? "")}`);
  }
}

async function testChat(client: DeepSeekClient): Promise<void> {
  section("单次 complete()");
  const result = await client.complete(request("test_chat", "请简单介绍一下你自己。"));
  assert.ok(result.ok, result.error?.message);
  printResult(result);
}

async function testUsage(client: DeepSeekClient): Promise<void> {
  section("usage / context_usage_ratio");
  const result = await client.complete(request("test_cache", "请用一句话解释什么是缓存。"));
  assert.ok(result.ok, result.error?.message);
  assert.ok(result.usage, "预期 usage 不为空");
  console.log(`回复: ${result.content}`);
  console.log(`prompt_tokens      : ${result.usage.promptTokens}`);
  console.log(`completion_tokens  : ${result.usage.completionTokens}`);
  console.log(`total_tokens       : ${result.usage.totalTokens}`);
  console.log(`缓存命中 tokens     : ${result.usage.promptCacheHitTokens}`);
  console.log(`缓存未命中 tokens   : ${result.usage.promptCacheMissTokens}`);
  console.log(
    `上下文占比          : ${(result.usage.totalTokens / client.contextWindow()).toFixed(6)}`,
  );
}

async function testBatch(client: DeepSeekClient): Promise<void> {
  section("batchComplete()");
  const questions = ["1+1等于几？", "天空为什么是蓝色的？", "请用一句话描述 TypeScript。"];
  const requests = questions.map((question, index) => request(`batch_${index}`, question));
  const results = await batchComplete(requests, { service: client, maxConcurrency: 2 });

  assert.equal(results.length, requests.length);
  for (const result of results) {
    assert.ok(result.ok, result.error?.message);
    console.log(`\n❓ ${result.request.inputMessage}`);
    console.log(`💬 ${result.content}`);
  }
}

async function testToolCallSingle(client: DeepSeekClient): Promise<void> {
  section("tool calling 第一转");
  const result = await client.complete(
    request("test_tool_single", "北京现在天气怎么样？", { tools: [WEATHER_TOOL] }),
  );
  assert.ok(result.ok, result.error?.message);
  assert.equal(result.finishReason, "tool_calls");
  assert.ok(result.toolCalls.length > 0, "预期至少一个 tool call");
  for (const toolCall of result.toolCalls) {
    console.log(`工具: ${toolCall.function.name}`);
    console.log(`参数: ${toolCall.function.arguments}`);
    console.log(`ID  : ${toolCall.id}`);
  }
}

async function testToolFullRound(client: DeepSeekClient): Promise<void> {
  section("tool calling 完整两转");
  const userQuestion = "北京和上海分别是什么天气？";
  const first = await client.complete(
    request("tool_round1", userQuestion, { tools: [WEATHER_TOOL] }),
  );
  assert.ok(first.ok, first.error?.message);
  assert.equal(first.finishReason, "tool_calls");
  assert.ok(first.aiMessage);

  const history: ChatMessage[] = [
    ...first.request.messages,
    { type: "human", content: userQuestion },
    first.aiMessage,
  ];
  for (const toolCall of first.toolCalls) {
    const args = JSON.parse(toolCall.function.arguments) as Record<string, unknown>;
    const output = getCurrentWeather(args);
    console.log(
      `  工具执行: ${toolCall.function.name}(${toolCall.function.arguments}) -> ${output}`,
    );
    history.push({ type: "tool", content: output, toolCallId: toolCall.id });
  }

  const second = await client.complete(
    new ChatCompletionRequest({
      site: "smoke:deepseek",
      label: "tool_round2",
      inputMessage: "",
      messages: history,
      tools: [WEATHER_TOOL],
      toolChoice: "none",
    }),
  );
  assert.ok(second.ok, second.error?.message);
  assert.equal(second.finishReason, "stop");
  assert.ok(second.content.length > 0, "最终回复不应为空");
  printResult(second);
}

async function testAgentLoop(client: DeepSeekClient): Promise<void> {
  section("agentLoop() + thinking");
  const messages: ChatMessage[] = [SYSTEM];
  const result = await agentLoop(
    {
      name: "tool_think",
      site: "smoke:deepseek",
      inputMessage: "广州今天天气怎么样？适合出门吗？",
      messages,
      tools: [WEATHER_TOOL],
      handlers: { get_current_weather: getCurrentWeather },
      service: client,
    },
    { thinking: true },
  );

  assert.ok(result.ok, "agentLoop 应成功完成");
  assert.ok(messages.length > 1, "agentLoop 应原地追加消息");
  console.log(getBufferString(messages, { renderToolCalls: true }));
}

async function testConcurrency(limit: number): Promise<void> {
  const total = Math.max(10, limit + 2);
  section(`并发限流（${total} 请求，上限 ${limit}）`);

  let active = 0;
  let maxActive = 0;
  const started: string[] = [];
  const trackedFetch: FetchLike = async (input, init) => {
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as { messages?: Array<{ content?: string }> })
        : {};
    const text = body.messages?.at(-1)?.content ?? "";
    const index = /^smoke-(\d+)/.exec(text)?.[1] ?? "?";
    started.push(index);
    active += 1;
    maxActive = Math.max(maxActive, active);
    try {
      return await fetch(input, init);
    } finally {
      active -= 1;
    }
  };
  // 独立 client：固定上限，不受环境变量影响。
  const limitedClient = new DeepSeekClient({
    maxConcurrency: limit,
    fetch: trackedFetch,
    logger: consoleLogger,
  });

  const requests = Array.from(
    { length: total },
    (_, index) =>
      new ChatCompletionRequest({
        site: "smoke:deepseek",
        label: `concurrency_${index + 1}`,
        inputMessage: `smoke-${index + 1}: 只回复数字 1`,
        messages: [{ type: "system", content: "你只回复一个数字。" }],
        maxTokens: 16,
        temperature: 0,
      }),
  );

  const beganAt = performance.now();
  const results = await Promise.all(requests.map((item) => limitedClient.complete(item)));
  const elapsedMs = performance.now() - beganAt;

  assert.equal(results.length, total);
  for (const result of results) {
    assert.ok(result.ok, `${result.label}: ${result.error?.message}`);
  }
  assert.equal(maxActive, limit, `最大同时在飞 ${maxActive}，预期 ${limit}`);
  assert.deepEqual(
    started,
    Array.from({ length: total }, (_, index) => String(index + 1)),
    "上线顺序应为提交顺序（FIFO）",
  );
  const queuedCount = results.filter((result) => result.queuedMs > 0).length;
  assert.ok(queuedCount > 0, "预期有请求发生排队");

  console.log(`总耗时: ${elapsedMs.toFixed(0)}ms`);
  console.log(`最大同时在飞: ${maxActive}/${limit}`);
  console.log(`发生排队的请求数: ${queuedCount}/${total}`);
  for (const result of results) {
    console.log(
      `  ${result.label}: queued=${result.queuedMs.toFixed(0)}ms elapsed=${result.elapsedMs.toFixed(0)}ms`,
    );
  }
}

async function testMultiTool(client: DeepSeekClient): Promise<void> {
  section("单次 response 内多工具调用");
  const result = await client.complete(
    request("test_tool_multi", "北京和上海分别是什么天气？", { tools: [WEATHER_TOOL] }),
  );
  assert.ok(result.ok, result.error?.message);
  assert.equal(result.finishReason, "tool_calls");
  assert.ok(result.toolCalls.length >= 2, `预期 >=2 个工具调用，实际 ${result.toolCalls.length}`);
  const cities = new Set(
    result.toolCalls.map((toolCall) => {
      const args = JSON.parse(toolCall.function.arguments) as Record<string, unknown>;
      return typeof args.city === "string" ? args.city : "";
    }),
  );
  assert.ok(cities.has("北京") && cities.has("上海"), `城市集合不完整: ${[...cities].join(", ")}`);
  console.log(`工具调用数: ${result.toolCalls.length}`);
}

async function testModelMatrix(client: DeepSeekClient): Promise<void> {
  section("模型矩阵（flash/pro × thinking off/on）");
  const cases = [
    { model: DEEPSEEK_MODEL_FLASH, thinking: false },
    { model: DEEPSEEK_MODEL_FLASH, thinking: true },
    { model: DEEPSEEK_MODEL_PRO, thinking: false },
    { model: DEEPSEEK_MODEL_PRO, thinking: true },
  ];
  const requests = cases.map(({ model, thinking }) =>
    request(`${model}__thinking=${String(thinking)}`, "请用一句话解释什么是递归。", {
      model,
      thinking,
    }),
  );

  const results = await batchComplete(requests, { service: client });
  for (const result of results) {
    assert.ok(result.ok, result.error?.message);
    console.log(`\n[${result.label}]`);
    printResult(result);
  }
}

type SmokeContext = {
  client: DeepSeekClient;
  maxConcurrency: number;
};

type SmokeCase = {
  name: string;
  summary: string;
  /** 只在 `--full` 下跑；`--only` 显式点名时不受限。 */
  fullOnly?: boolean;
  run: (context: SmokeContext) => Promise<void>;
};

const SMOKE_CASES: readonly SmokeCase[] = [
  {
    name: "buffer",
    summary: "getBufferString 消息拼接",
    run: async () => testGetBufferString(),
  },
  {
    name: "models",
    summary: "列出可用模型",
    run: async ({ client }) => await testListModels(client),
  },
  {
    name: "balance",
    summary: "查询账户余额",
    run: async ({ client }) => await testGetBalance(client),
  },
  {
    name: "chat",
    summary: "单次 complete()",
    run: async ({ client }) => await testChat(client),
  },
  {
    name: "usage",
    summary: "usage 与上下文占比",
    run: async ({ client }) => await testUsage(client),
  },
  {
    name: "batch",
    summary: "batchComplete() 批量并发",
    run: async ({ client }) => await testBatch(client),
  },
  {
    name: "tool-single",
    summary: "tool calling 第一转",
    run: async ({ client }) => await testToolCallSingle(client),
  },
  {
    name: "tool-round",
    summary: "tool calling 完整两转",
    run: async ({ client }) => await testToolFullRound(client),
  },
  {
    name: "agent-loop",
    summary: "agentLoop() + thinking",
    run: async ({ client }) => await testAgentLoop(client),
  },
  {
    name: "concurrency",
    summary: "并发上限与 FIFO 排队",
    run: async ({ maxConcurrency }) => await testConcurrency(maxConcurrency),
  },
  {
    name: "multi-tool",
    summary: "单次 response 内多工具调用",
    fullOnly: true,
    run: async ({ client }) => await testMultiTool(client),
  },
  {
    name: "model-matrix",
    summary: "flash/pro × thinking off/on",
    fullOnly: true,
    run: async ({ client }) => await testModelMatrix(client),
  },
];

const smokeOptions = z.object({
  full: z.boolean().default(false),
  list: z.boolean().default(false),
  only: z.string().trim().min(1, "--only 需要用例名").optional(),
  maxConcurrency: z.coerce
    .number()
    .refine((value) => Number.isInteger(value) && value > 0, {
      message: "--max-concurrency 必须是正整数",
    })
    .default(DEFAULT_DEEPSEEK_MAX_CONCURRENCY),
});

type SmokeOptions = z.infer<typeof smokeOptions>;

function createProgram(): Command {
  return new Command("pnpm smoke:deepseek")
    .description("DeepSeek 冒烟测试（真实调用 API，可能产生费用）。")
    .option("--full", "额外跑多工具调用与模型矩阵")
    .option("--only <cases>", "只跑指定用例，逗号分隔（见 --list）")
    .option("--list", "列出全部用例后退出")
    .option("--max-concurrency <n>", `并发用例的请求上限，默认 ${DEFAULT_DEEPSEEK_MAX_CONCURRENCY}`)
    .showHelpAfterError()
    .showSuggestionAfterError()
    .exitOverride();
}

function selectCases(options: SmokeOptions): readonly SmokeCase[] {
  if (options.only === undefined) {
    return SMOKE_CASES.filter((item) => options.full || item.fullOnly !== true);
  }
  const names = [...new Set(options.only.split(",").map((name) => name.trim()))];
  if (names.length === 0 || names.some((name) => name.length === 0)) {
    throw new Error("--only 需要至少一个用例名（见 --list）");
  }
  return names.map((name) => {
    const found = SMOKE_CASES.find((item) => item.name === name);
    if (!found) {
      throw new Error(
        `未知用例 ${JSON.stringify(name)}；可用：${SMOKE_CASES.map((item) => item.name).join(", ")}`,
      );
    }
    return found;
  });
}

function printCases(): void {
  for (const item of SMOKE_CASES) {
    const tag = item.fullOnly === true ? "[full] " : "";
    console.log(`  ${item.name.padEnd(14)} ${tag}${item.summary}`);
  }
}

async function main(argv: readonly string[]): Promise<void> {
  const program = createProgram();
  try {
    program.parse([...argv], { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError) {
      if (DISPLAY_CODES.has(error.code)) {
        return;
      }
      process.exitCode = error.exitCode;
      return;
    }
    throw error;
  }

  const options = smokeOptions.parse(program.opts());
  if (options.list) {
    printCases();
    return;
  }
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error("❌ DEEPSEEK_API_KEY 未设置；请在仓库根目录 .env 中配置后重试。");
    process.exitCode = 1;
    return;
  }

  const selected = selectCases(options);
  const client = new DeepSeekClient({ logger: consoleLogger });
  for (const testCase of selected) {
    await testCase.run({ client, maxConcurrency: options.maxConcurrency });
  }
  console.log(`\n✅ DeepSeek smoke 全部通过（${selected.length} 项）`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const message =
    error instanceof z.ZodError
      ? error.issues.map((issue) => issue.message).join("; ")
      : error instanceof Error
        ? error.message
        : String(error);
  console.error(`\n❌ smoke:deepseek 失败：${message}`);
  process.exitCode = 1;
});
