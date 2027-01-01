import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTurnTrace,
  gcTrace,
  listTraceFiles,
  listTurns,
  readTurn,
  renderTurnFiles,
  renderTurnText,
  tailEvents,
  traceEnabled,
  traceEvent,
  traceRoot,
  traceStats,
} from "../src/var-files/trace";

const GAME = { id: "game-1", slug: "trace-test" };
const USER = "developer";
const USAGE = {
  promptTokens: 10,
  completionTokens: 2,
  totalTokens: 12,
  promptCacheHitTokens: 0,
  promptCacheMissTokens: 0,
  reasoningTokens: 0,
};

describe("trace", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "ai-trpg-trace-"));
    process.env.TRACE_DIR = dir;
  });

  afterAll(async () => {
    delete process.env.TRACE_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it("开关：未配置时测试环境不写，显式值优先", () => {
    expect(traceEnabled({ NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(false);
    expect(traceEnabled({ NODE_ENV: "development" } as NodeJS.ProcessEnv)).toBe(true);
    expect(traceEnabled({ TRACE_ENABLED: "false" } as NodeJS.ProcessEnv)).toBe(false);
    expect(traceEnabled({ TRACE_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("跨局时回合按开始时间排，而不是按文件顺序", async () => {
    // 先写 b（slug 排序在后），再写 a：文件顺序是 a、b，时间顺序是 b、a。
    const later = createTurnTrace({
      game: { id: "game-b", slug: "trace-order-b" },
      user: USER,
      turnKind: "player",
      turnId: "turn-late",
      enabled: true,
    });
    if (!later) {
      throw new Error("轨迹未创建");
    }
    await traceEvent(later, { event: "turn_start", label: "late" });
    await traceEvent(later, { event: "turn_end", ok: true, loopSuccess: true });

    await new Promise((resolve) => setTimeout(resolve, 5));

    const earlier = createTurnTrace({
      game: { id: "game-a", slug: "trace-order-a" },
      user: USER,
      turnKind: "player",
      turnId: "turn-earlier",
      enabled: true,
    });
    if (!earlier) {
      throw new Error("轨迹未创建");
    }
    await traceEvent(earlier, { event: "turn_start", label: "earlier" });
    await traceEvent(earlier, { event: "turn_end", ok: true, loopSuccess: true });

    const all = (await listTurns()).filter((turn) => turn.turnId.startsWith("turn-"));
    expect(all.slice(-2).map((turn) => turn.turnId)).toEqual(["turn-late", "turn-earlier"]);
  });

  it("语料里时间坏掉时不影响读，也不编时间", async () => {
    // 手写一行 `at` 是数字的记录：读侧不校验文件，写侧也不该因为脏数据崩掉。
    const dirOfGame = join(dir, USER, "trace-dirty");
    await mkdir(dirOfGame, { recursive: true });
    await writeFile(
      join(dirOfGame, "20990101.jsonl"),
      `${JSON.stringify({
        v: 1,
        at: 1,
        gameId: "game-dirty",
        gameSlug: "trace-dirty",
        user: USER,
        turnId: "turn-dirty",
        turnKind: "player",
        event: "turn_start",
        label: "dirty",
      })}\n`,
      "utf8",
    );

    // 同一回合后面还有一行可读时间：起始时间从它来，而不是留空。
    await writeFile(
      join(dirOfGame, "20990101.jsonl"),
      `${JSON.stringify({
        v: 1,
        at: "2099-01-01T00:00:05.000Z",
        gameId: "game-dirty",
        gameSlug: "trace-dirty",
        user: USER,
        turnId: "turn-dirty",
        turnKind: "player",
        event: "turn_end",
        ok: true,
      })}\n`,
      { flag: "a" },
    );

    const turns = await listTurns({ gameSlug: "trace-dirty" });
    expect(turns.map((turn) => turn.turnId)).toEqual(["turn-dirty"]);
    expect(turns[0]?.startedAt).toBe("2099-01-01T00:00:05.000Z");
  });

  it("写入后能按回合复读、跨回合聚合、取最近事件", async () => {
    const first = createTurnTrace({
      game: GAME,
      user: USER,
      turnKind: "actor",
      turnId: "turn-1",
      enabled: true,
    });
    if (!first) {
      throw new Error("轨迹未创建");
    }
    await traceEvent(first, {
      event: "turn_start",
      label: "守烬人",
      actorName: "守烬人",
      contentVersion: "v1",
    });
    await traceEvent(first, {
      event: "llm_call",
      iteration: 1,
      label: "守烬人",
      site: "actor-turn",
      settings: {
        model: "test",
        thinking: false,
        toolChoice: "auto",
        reasoningEffort: null,
        temperature: null,
        maxTokens: null,
      },
      tools: [],
      inputMessage: "本次任务",
      messages: [
        { type: "system", content: "系统提示" },
        { type: "human", content: "记忆消息" },
      ],
    });
    await traceEvent(first, {
      event: "llm_result",
      iteration: 1,
      label: "守烬人",
      content: "你好。",
      toolCalls: [{ id: "c1", type: "function", function: { name: "say", arguments: "{}" } }],
      usage: USAGE,
      elapsedMs: 12,
      queuedMs: 34,
    });
    await traceEvent(first, { event: "plan", actions: [{ kind: "say" }] });
    await traceEvent(first, { event: "rejected", code: "action_rejected", reason: "目标不在场" });
    await traceEvent(first, {
      event: "phase",
      name: "death",
      status: "failed",
      actorName: "测试角色",
      detail: { reason: "事务冲突" },
    });
    await traceEvent(first, { event: "turn_end", ok: false, loopSuccess: true });

    const second = createTurnTrace({
      game: GAME,
      user: USER,
      turnKind: "player",
      turnId: "turn-2",
      enabled: true,
    });
    if (!second) {
      throw new Error("轨迹未创建");
    }
    await traceEvent(second, { event: "turn_start", label: "wait" });
    await traceEvent(second, { event: "plan", actions: [{ kind: "wait" }] });
    await traceEvent(second, { event: "applied", actionKind: "wait", feedback: "你留在原地。" });
    await traceEvent(second, { event: "turn_end", ok: true, loopSuccess: true });

    const turns = await listTurns({ gameSlug: GAME.slug });
    expect(turns.map((turn) => turn.turnId)).toEqual(["turn-1", "turn-2"]);
    expect(turns[0]).toMatchObject({
      turnKind: "actor",
      ok: false,
      loopSuccess: true,
      rejected: "目标不在场",
      llmCalls: 1,
      promptTokens: 10,
      completionTokens: 2,
      actions: ["say"],
      failedPhases: ["death"],
    });
    expect(turns[1]?.actions).toEqual(["wait"]);

    const events = await readTurn("turn-1", { gameSlug: GAME.slug });
    expect(events.map((line) => line.event)).toEqual([
      "turn_start",
      "llm_call",
      "llm_result",
      "plan",
      "rejected",
      "phase",
      "turn_end",
    ]);

    const tail = await tailEvents({ gameSlug: GAME.slug, limit: 3 });
    expect(tail.map((line) => line.event)).toEqual(["plan", "applied", "turn_end"]);

    const rendered = renderTurnText(events);
    expect(rendered).toContain("## 第 1 次迭代 · LLM 请求");
    expect(rendered).toContain("model: test");
    expect(rendered).toContain("排队 34ms");
    expect(rendered).toContain("### 第 1 次迭代 · 上下文消息");
    expect(rendered).toContain("system: 系统提示\n\n---\n\nhuman: 记忆消息");
    expect(rendered).toContain("### 第 1 次迭代 · 任务提示词（追加在队尾）");
    expect(rendered.indexOf("### 第 1 次迭代 · 上下文消息")).toBeLessThan(
      rendered.indexOf("### 第 1 次迭代 · 任务提示词"),
    );
    expect(rendered).toContain("## 计划");
    expect(rendered).toContain("## 被拒");
    expect(rendered).toContain("## 子阶段");
    expect(rendered).toContain("death: failed (测试角色)");
    expect(rendered).toContain("reason: 事务冲突");
    expect(rendered).toContain("## 结束");

    const files = renderTurnFiles(events);
    expect(files.map((file) => file.name)).toEqual([
      "00-turn.md",
      "01-iteration-01-request-response.md",
    ]);
    expect(files[0]?.text).toContain("## 计划");
    expect(files[0]?.text).not.toContain("## 第 1 次迭代 · LLM 请求");
    expect(files[1]?.text).toContain("## 第 1 次迭代 · LLM 请求");
    expect(files[1]?.text).not.toContain("## 计划");

    const stats = await traceStats({ gameSlug: GAME.slug });
    expect(stats.turns).toBe(2);
    expect(stats.ok).toBe(1);
    expect(stats.failed).toBe(1);
    expect(stats.rejections).toEqual({ action_rejected: 1 });
    expect(stats.phases).toEqual({ "death:failed": 1 });
    expect(stats.llm).toEqual({ calls: 1, errors: 0, promptTokens: 10, completionTokens: 2 });
    expect(stats.tools).toEqual({ say: 1 });
    expect(traceRoot()).toBe(dir);
  });

  it("保留策略：老文件默认压缩归档，归档后仍可读；--delete 才真删", async () => {
    const gameDir = join(dir, USER, "trace-gc");
    await mkdir(gameDir, { recursive: true });
    const line = (turnId: string) =>
      `${JSON.stringify({
        v: 1,
        at: "2025-01-01T00:00:00.000Z",
        gameId: "game-gc",
        gameSlug: "trace-gc",
        user: USER,
        turnId,
        turnKind: "player",
        event: "turn_start",
        label: "old",
      })}\n`;
    await writeFile(join(gameDir, "20250101.jsonl"), line("old-turn"), "utf8");

    const dryRun = await gcTrace("20260101", { gameSlug: "trace-gc", dryRun: true });
    expect(dryRun.compressed.map((file) => file.endsWith("20250101.jsonl"))).toEqual([true]);

    const compressed = await gcTrace("20260101", { gameSlug: "trace-gc" });
    expect(compressed.compressed).toHaveLength(1);
    // 归档后读取侧透明支持 .jsonl.gz。
    expect((await listTurns({ gameSlug: "trace-gc" })).map((turn) => turn.turnId)).toEqual([
      "old-turn",
    ]);

    // 同一天继续追加：归档在前、新文件在后，读取顺序等于发生顺序。
    await writeFile(join(gameDir, "20250101.jsonl"), line("new-turn"), "utf8");
    expect((await listTurns({ gameSlug: "trace-gc" })).map((turn) => turn.turnId)).toEqual([
      "old-turn",
      "new-turn",
    ]);

    const deleted = await gcTrace("20260101", { gameSlug: "trace-gc", delete: true });
    expect(deleted.deleted).toHaveLength(2);
    expect(await listTurns({ gameSlug: "trace-gc" })).toEqual([]);
  });

  it("不同用户的同名 slug 分目录，按 user/slug 只读其中一局", async () => {
    const traceOf = (user: string, id: string, turnId: string) =>
      createTurnTrace({
        game: { id, slug: "shared-slug" },
        user,
        turnKind: "actor",
        turnId,
        enabled: true,
      });
    const alice = traceOf("alice", "game-alice", "turn-alice");
    const bob = traceOf("bob", "game-bob", "turn-bob");
    await traceEvent(alice, { event: "turn_start", label: "a" });
    await traceEvent(bob, { event: "turn_start", label: "b" });

    const merged = await listTurns({ gameSlug: "shared-slug" });
    expect(merged.map((turn) => turn.turnId).sort()).toEqual(["turn-alice", "turn-bob"]);
    const onlyAlice = await listTurns({ gameSlug: "alice/shared-slug" });
    expect(onlyAlice.map((turn) => turn.turnId)).toEqual(["turn-alice"]);

    const { games } = await listTraceFiles();
    expect(games.some((game) => game.user === "alice" && game.slug === "shared-slug")).toBe(true);
    expect(games.some((game) => game.user === "bob" && game.slug === "shared-slug")).toBe(true);
  });

  it("关闭时不落任何文件", async () => {
    const trace = createTurnTrace({ game: GAME, user: USER, turnKind: "stage" });
    expect(trace).toBeUndefined();
    await traceEvent(trace, { event: "turn_start", label: "无" });
  });

  it("目录清单只列有文件的局，按最近写入排序", async () => {
    const { dir: root, games } = await listTraceFiles();
    expect(root).toBe(dir);

    const entry = games.find((game) => game.slug === GAME.slug);
    expect(entry).toBeDefined();
    expect(entry?.files.length).toBeGreaterThan(0);
    expect(entry?.files[0]?.name).toMatch(/^\d{8}\.jsonl(\.gz)?$/);
    expect(entry?.bytes).toBeGreaterThan(0);
    expect(entry?.lastAt).not.toBeNull();

    const lastAts = games.map((game) => game.lastAt ?? "");
    expect([...lastAts].sort().reverse()).toEqual(lastAts);
  });
});
