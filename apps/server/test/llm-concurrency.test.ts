import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEEPSEEK_MAX_CONCURRENCY,
  DeepSeekClient,
  type DeepSeekClientOptions,
} from "../src/deepseek/client";
import { loadEnv } from "../src/env";
import { ConcurrencyLimiter } from "../src/llm/concurrency";
import { ChatCompletionRequest } from "../src/llm/types";

type Handler = (url: string, init: RequestInit | undefined) => Promise<Response>;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function successPayload(): Record<string, unknown> {
  return {
    choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
  };
}

function request(label: string, extra: Partial<{ signal: AbortSignal; timeoutMs: number }> = {}) {
  return new ChatCompletionRequest({
    label,
    site: "test",
    inputMessage: label,
    messages: [{ type: "system", content: "sys" }],
    ...extra,
  });
}

function makeClient(
  handler: Handler,
  options: Partial<DeepSeekClientOptions> = {},
): DeepSeekClient {
  return new DeepSeekClient({
    apiKey: "test-key",
    ...options,
    fetch: async (url, init) => handler(url, init),
  });
}

function inputTextOf(init: RequestInit | undefined): string {
  const raw = init?.body;
  if (typeof raw !== "string") {
    throw new TypeError("请求 body 不是字符串");
  }
  const body = JSON.parse(raw) as { messages: Array<{ content: string }> };
  return body.messages.at(-1)?.content ?? "";
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let index = 0; index < 200; index += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("等待条件超时");
}

describe("ConcurrencyLimiter", () => {
  it("拒绝非法上限", () => {
    expect(() => new ConcurrencyLimiter(0)).toThrow(RangeError);
    expect(() => new ConcurrencyLimiter(1.5)).toThrow(RangeError);
  });

  it("上限内放行，超出按 FIFO 排队", async () => {
    const limiter = new ConcurrencyLimiter(2);
    const releaseFirst = await limiter.acquire();
    const releaseSecond = await limiter.acquire();
    expect(limiter.active).toBe(2);

    const order: number[] = [];
    const third = limiter.acquire().then((release) => {
      order.push(3);
      return release;
    });
    const fourth = limiter.acquire().then((release) => {
      order.push(4);
      return release;
    });
    expect(limiter.waiting).toBe(2);

    releaseFirst();
    const releaseThird = await third;
    expect(order).toEqual([3]);
    expect(limiter.active).toBe(2);

    releaseSecond();
    const releaseFourth = await fourth;
    expect(order).toEqual([3, 4]);

    releaseThird();
    releaseFourth();
    expect(limiter.active).toBe(0);
  });

  it("排队期间取消摘队且不占槽位", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const releaseFirst = await limiter.acquire();
    const controller = new AbortController();
    const reason = new Error("作业在执行中被取消");
    const waiting = limiter.acquire(controller.signal);
    expect(limiter.waiting).toBe(1);

    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    expect(limiter.waiting).toBe(0);

    releaseFirst();
    expect(limiter.active).toBe(0);
    const releaseAgain = await limiter.acquire();
    releaseAgain();
  });

  it("已经取消的信号不占槽位", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const controller = new AbortController();
    const reason = new Error("提前取消");
    controller.abort(reason);
    await expect(limiter.acquire(controller.signal)).rejects.toBe(reason);
    expect(limiter.active).toBe(0);
    expect(limiter.waiting).toBe(0);
  });

  it("重复释放不破坏计数", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const release = await limiter.acquire();
    release();
    release();
    expect(limiter.active).toBe(0);
  });
});

describe("DeepSeekClient 并发上限", () => {
  it("单 key 同时在飞的请求不超上限，超出的按 FIFO 排队", async () => {
    const pending: Array<() => void> = [];
    const started: string[] = [];
    let active = 0;
    let maxActive = 0;
    let completed = 0;

    const client = makeClient(
      async (_url, init) => {
        const text = inputTextOf(init);
        started.push(text);
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((resolve) => pending.push(resolve));
        active -= 1;
        completed += 1;
        return jsonResponse(successPayload());
      },
      { maxConcurrency: 2 },
    );

    const all = Promise.all(
      ["r0", "r1", "r2", "r3", "r4"].map((label) => client.complete(request(label))),
    );
    const ticker = setInterval(() => {
      pending.shift()?.();
    }, 2);
    const results = await all;
    clearInterval(ticker);

    expect(results.every((result) => result.ok)).toBe(true);
    expect(maxActive).toBe(2);
    expect(completed).toBe(5);
    expect(started).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });

  it("排队时取消：不落到线上，按取消原因原样抛出", async () => {
    const pending: Array<() => void> = [];
    const seen: string[] = [];
    const client = makeClient(
      async (_url, init) => {
        const text = inputTextOf(init);
        seen.push(text);
        if (text === "first") {
          await new Promise<void>((resolve) => pending.push(resolve));
        }
        return jsonResponse(successPayload());
      },
      { maxConcurrency: 1 },
    );

    const first = client.complete(request("first"));
    await waitUntil(() => pending.length === 1);

    const controller = new AbortController();
    const reason = new Error("作业在执行中被取消");
    const second = client.complete(request("second", { signal: controller.signal }));
    controller.abort(reason);
    await expect(second).rejects.toBe(reason);
    expect(seen).toEqual(["first"]);

    pending.shift()?.();
    expect((await first).ok).toBe(true);
    expect((await client.complete(request("third"))).ok).toBe(true);
    expect(seen).toEqual(["first", "third"]);
  });

  it("通讯失败也释放槽位", async () => {
    let calls = 0;
    const client = makeClient(
      async () => {
        calls += 1;
        if (calls === 1) {
          throw new TypeError("fetch failed");
        }
        return jsonResponse(successPayload());
      },
      { maxConcurrency: 1 },
    );

    const failed = await client.complete(request("a"));
    expect(failed.ok).toBe(false);
    expect(failed.error?.kind).toBe("connection");
    const next = await client.complete(request("b"));
    expect(next.ok).toBe(true);
  });

  it("排队时间不计入单次请求超时，并单独记在 queuedMs 上", async () => {
    const client = makeClient(
      async (_url, init) => {
        if (inputTextOf(init) === "first") {
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        return jsonResponse(successPayload());
      },
      { maxConcurrency: 1 },
    );

    const first = client.complete(request("first", { timeoutMs: 1_000 }));
    const second = client.complete(request("second", { timeoutMs: 20 }));
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult.ok).toBe(true);
    expect(firstResult.queuedMs).toBe(0);
    expect(secondResult.ok).toBe(true);
    expect(secondResult.queuedMs).toBeGreaterThan(0);
  });

  it("非法 maxConcurrency 在构造期失败；环境变量非法在取槽时明确报错", async () => {
    expect(() => new DeepSeekClient({ apiKey: "k", maxConcurrency: 0 })).toThrow(RangeError);
    expect(() => new DeepSeekClient({ apiKey: "k", maxConcurrency: 1.5 })).toThrow(RangeError);

    const previous = process.env.DEEPSEEK_MAX_CONCURRENCY;
    process.env.DEEPSEEK_MAX_CONCURRENCY = "0";
    try {
      const client = makeClient(async () => jsonResponse(successPayload()));
      await expect(client.complete(request("x"))).rejects.toThrow("DEEPSEEK_MAX_CONCURRENCY");
    } finally {
      if (previous === undefined) {
        delete process.env.DEEPSEEK_MAX_CONCURRENCY;
      } else {
        process.env.DEEPSEEK_MAX_CONCURRENCY = previous;
      }
    }
  });

  it("env 校验提供默认值与正整数解析", () => {
    expect(loadEnv({ NODE_ENV: "test" } as NodeJS.ProcessEnv).DEEPSEEK_MAX_CONCURRENCY).toBe(
      DEFAULT_DEEPSEEK_MAX_CONCURRENCY,
    );
    expect(
      loadEnv({ NODE_ENV: "test", DEEPSEEK_MAX_CONCURRENCY: "7" } as NodeJS.ProcessEnv)
        .DEEPSEEK_MAX_CONCURRENCY,
    ).toBe(7);
  });
});
