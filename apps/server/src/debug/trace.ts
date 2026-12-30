/**
 * 过程轨迹：一局游戏的动作因果，按局分目录、按天追加 JSONL。
 *
 * 读者顺序是 agent → 人，所以它刻意做成「文件 + 事件」而不是「流 + 日志行」：
 * 跑完之后能被重新读取、跨局跨天聚合、用 rg/jq 直接分析；指标与正文在同一条事件里，
 * 不需要解析散文就能统计拒绝原因、失败阶段、工具使用。
 *
 * 三层各自一个所有者，互不替代：L0 状态在数据库（角色此刻知道什么），
 * 这里只记 L1 轨迹（这一回合发生了什么），L2 进程日志是 pino（启动、5xx、未捕获异常）。
 *
 * 目录：<repoRoot>/var/trace/<user>/<gameSlug>/<YYYYMMDD>.jsonl，可用 `TRACE_DIR` 覆盖。
 * 落盘是尽力而为：写不进去只告警一次，不回滚游戏。
 */

import { randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { getBufferString } from "../llm/messages";
import type { ChatMessage, ToolCall, ToolDefinition, Usage } from "../llm/types";
import { varRoot } from "../paths";

export const TRACE_VERSION = 1;
export const ENV_TRACE_SWITCH = "TRACE_ENABLED";
export const TRACE_DIR_ENV = "TRACE_DIR";

const FALSE_VALUES = new Set(["0", "false", "no", "off"]);

/** 一局里的一条回合轨迹；`turnId` 贯穿该回合写入的所有事件。 */
export type TraceContext = {
  gameId: string;
  gameSlug: string;
  user: string;
  turnId: string;
  turnKind: TraceTurnKind;
};

export type TraceTurnKind =
  | "player"
  | "actor"
  | "stage"
  | "world"
  | "affix"
  | "death"
  | "appearance"
  | "drop"
  | "story";

/** 落盘的一行：公共字段 + 事件本体；新增事件只加成员，不改已有字段。 */
export type TraceLine = {
  v: number;
  at: string;
  gameId: string;
  gameSlug: string;
  user: string;
  turnId: string;
  turnKind: TraceTurnKind;
} & TraceEvent;

/**
 * 事件目录。判定标准仍是「复盘时能不能只靠它还原这一回合」：
 * 决策输入（llm_call）、决策输出（llm_result）、计划与应用（plan/applied）、
 * 拒绝原因（rejected）、子阶段结果（phase）、回合边界（turn_start/turn_end）。
 */
export type TraceEvent =
  | {
      event: "turn_start";
      label: string;
      actorId?: string;
      actorName?: string;
      stageId?: string;
      stageName?: string;
      contentVersion?: string;
      /** 读出这一刻的回合时刻（规划看到的世界的时刻）。 */
      turnClock?: number;
      /** 这一回合落账后所在的时刻；被拒时不会到达。 */
      at?: number;
    }
  | { event: "turn_end"; ok: boolean; loopSuccess?: boolean; detail?: unknown }
  | {
      event: "llm_call";
      iteration: number;
      /** 同一次迭代内的第几次发出；只有就地重试时才会 > 1。 */
      attempt?: number;
      loopId?: string;
      label: string;
      /** 站点名，指哪段提示词。 */
      site: string;
      /** 这次请求实际使用的生成参数；model 为空表示由 provider 取默认值。 */
      settings: {
        model: string | null;
        thinking: boolean;
        toolChoice: string;
        reasoningEffort: string | null;
        temperature: number | null;
        maxTokens: number | null;
      };
      /** 工具定义全文（含描述与参数 schema），提示词调优时看的就是它。 */
      tools: readonly ToolDefinition[];
      inputMessage: string;
      messages: readonly ChatMessage[];
    }
  | {
      event: "llm_result";
      iteration: number;
      /** 同一次迭代内的第几次响应；只有就地重试时才会 > 1。 */
      attempt?: number;
      loopId?: string;
      label: string;
      finishReason?: string;
      content?: string;
      reasoningContent?: string;
      toolCalls?: readonly ToolCall[];
      usage?: Usage | null;
      elapsedMs?: number;
      /** 等待并发槽位的耗时。 */
      queuedMs?: number;
      contextUsageRatio?: number | null;
      error?: { kind: string; message: string; retryable: boolean };
    }
  | { event: "plan"; actions: unknown }
  | { event: "applied"; actionKind: string; feedback?: string; detail?: unknown }
  | { event: "rejected"; code: string; reason: string }
  | {
      event: "name_leak";
      observerActorId: string;
      observerName: string;
      matchedName: string;
      subjectActorIds: readonly string[];
      severity: "high" | "medium" | "low";
      communicationKind: "say" | "whisper" | "announce" | "call" | null;
      inDialogue: boolean;
      messageSequence: number;
      messageType: "system" | "human" | "ai" | "tool";
      messageKind: string | null;
      part: "content" | "tool_calls";
      excerpt: string;
    }
  | {
      event: "name_audit_alert";
      code: "missing_dialogue_structure" | "unexpected_dialogue_structure";
      observerActorId: string;
      observerName: string;
      messageSequence: number;
      messageType: "system" | "human" | "ai" | "tool";
      messageKind: string | null;
      missing: readonly string[];
      detail: string;
    }
  | {
      event: "dialogue_audit";
      allowed: boolean;
      reason: string;
      categories: readonly string[];
      failureKind?: string;
      auditId?: string;
      latencyMs: number;
      model: string;
      contentHash: string;
    }
  | {
      event: "observed";
      /** 观察去向：舞台内广播 / stage 自己的记忆 / 只给当事人自己。 */
      via: "stage-actors" | "stage-memory" | "world-memory" | "self" | "direct";
      kind: string;
      stageId?: string;
      sourceActorId?: string;
      /** 发起者已离开舞台（如 move）时可能缺失；以 id 为准。 */
      sourceActorName?: string;
      /** 每个收件人实际看到的内容（当事人与旁观者措辞不同）。 */
      recipients?: readonly { actorId: string; actorName: string; content: string }[];
      /** 非广播去向（舞台记忆、自我观察）的正文。 */
      content?: string;
    }
  | {
      event: "phase";
      name: string;
      status: "ok" | "failed" | "skipped";
      actorName?: string;
      detail?: unknown;
    }
  | {
      /**
       * 一次推进与回合顺位的对账：谁被推了，回合顺位当时认为该轮到谁。
       *
       * 只记事实、不下判断：偏离的标准还没定，先把两边名次摆在一起，将来再决定怎么读。
       */
      event: "dispatch";
      actorId: string;
      actorName: string;
      roundId: string;
      expectedPosition: number | null;
      actualPosition: number | null;
      /** 名次一致为 true，不一致为 false，任一边缺名次时为 null。 */
      followed: boolean | null;
    };

/** 未显式配置时默认开启；测试环境不落盘，避免污染语料并拖慢用例。 */
export function traceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[ENV_TRACE_SWITCH]?.trim().toLowerCase();
  if (raw !== undefined && raw !== "") {
    return !FALSE_VALUES.has(raw);
  }
  return env.NODE_ENV !== "test" && env.VITEST === undefined;
}

/** 轨迹根目录：固定落在仓库根，不依赖进程 cwd。 */
export function traceRoot(env: NodeJS.ProcessEnv = process.env): string {
  const override = env[TRACE_DIR_ENV]?.trim();
  return override && override.length > 0 ? resolve(override) : join(varRoot(), "trace");
}

/** 开一条回合轨迹；`enabled` 仅供需要强制开关的调用方与测试使用。 */
export function createTurnTrace(input: {
  game: { id: string; slug: string };
  user: string;
  turnKind: TraceTurnKind;
  turnId?: string;
  enabled?: boolean;
}): TraceContext | undefined {
  if (!(input.enabled ?? traceEnabled())) {
    return undefined;
  }
  return {
    gameId: input.game.id,
    gameSlug: input.game.slug,
    user: input.user,
    turnId: input.turnId ?? randomUUID(),
    turnKind: input.turnKind,
  };
}

const UNSAFE_PATH = /[^0-9A-Za-z_.-]/g;
let warnedWriteFailure = false;
let appendQueue: Promise<void> = Promise.resolve();

function dayStamp(now: Date): string {
  const text = now.toISOString();
  return `${text.slice(0, 4)}${text.slice(5, 7)}${text.slice(8, 10)}`;
}

function safeDir(value: string): string {
  return value.replace(UNSAFE_PATH, "_");
}

function traceFile(trace: TraceContext, now: Date): string {
  const user = safeDir(trace.user) || "unknown";
  const slug = safeDir(trace.gameSlug) || trace.gameId.slice(0, 8);
  return join(traceRoot(), user, slug, `${dayStamp(now)}.jsonl`);
}

/**
 * 追加一条事件。
 *
 * 同进程内串行追加，避免并发回合把 JSONL 行写花；跨进程共写请按实例分目录。
 * 写失败只提示一次，不抛给游戏层——轨迹是旁路，不该让游戏回合失败。
 */
export async function traceEvent(
  trace: TraceContext | undefined,
  event: TraceEvent,
): Promise<void> {
  if (!trace) {
    return;
  }
  const now = new Date();
  const line = `${JSON.stringify({ v: TRACE_VERSION, at: now.toISOString(), ...trace, ...event })}\n`;
  const file = traceFile(trace, now);
  appendQueue = appendQueue.then(async () => {
    try {
      await mkdir(dirname(file), { recursive: true });
      await appendFile(file, line, "utf8");
    } catch (error) {
      if (!warnedWriteFailure) {
        warnedWriteFailure = true;
        console.error(`[trace] 轨迹写入失败，后续同类错误不再提示: ${String(error)}`);
      }
    }
  });
  await appendQueue;
}

// ---- 读取与聚合（CLI 用；只读，不改任何状态） ----

export type TraceTurnSummary = {
  turnId: string;
  gameSlug: string;
  turnKind: TraceTurnKind;
  startedAt: string;
  label?: string;
  actorName?: string;
  stageName?: string;
  ok?: boolean;
  loopSuccess?: boolean;
  llmCalls: number;
  llmErrors: number;
  actions: string[];
  rejected?: string;
  failedPhases: string[];
  promptTokens: number;
  completionTokens: number;
};

export type TraceStats = {
  turns: number;
  ok: number;
  failed: number;
  events: Record<string, number>;
  rejections: Record<string, number>;
  llm: { calls: number; errors: number; promptTokens: number; completionTokens: number };
  tools: Record<string, number>;
  phases: Record<string, number>;
};

export type TraceQuery = {
  /** 只读某一局；省略时聚合所有局的轨迹。 */
  gameSlug?: string;
  /** 只读该日期（YYYYMMDD）之后（含）的文件。 */
  since?: string;
  limit?: number;
};

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** `20261028.jsonl[.gz]` → `20261028`；不是轨迹文件时返回 undefined。 */
function traceDayOf(fileName: string): string | undefined {
  const match = /^(\d{8})\.jsonl(\.gz)?$/.exec(fileName);
  return match?.[1];
}

/** 同一天里，归档的旧文件排在当天新追加的文件之前，保证读取顺序等于发生顺序。 */
function compareTraceFiles(a: string, b: string): number {
  const dayA = traceDayOf(a) ?? "";
  const dayB = traceDayOf(b) ?? "";
  if (dayA !== dayB) {
    return dayA < dayB ? -1 : 1;
  }
  const archivedA = a.endsWith(".gz") ? 0 : 1;
  const archivedB = b.endsWith(".gz") ? 0 : 1;
  return archivedA - archivedB;
}

function safeParseLine(line: string): TraceLine | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed) as TraceLine;
  } catch {
    return undefined;
  }
}

/** 目录里的一份轨迹文件；阅览器只读这些元数据，不解析正文。 */
export type TraceFileEntry = {
  name: string;
  /** `YYYYMMDD`，与文件名同源。 */
  day: string;
  bytes: number;
  modifiedAt: string;
};

/** 一个局目录：它有什么文件、占多大、最近写过没有。 */
export type TraceGameEntry = {
  /** 归属目录名（用户名已做非法字符替换）。 */
  user: string;
  /** 目录名：写盘时 slug 已做非法字符替换，所以它就是落盘的标识。 */
  slug: string;
  files: TraceFileEntry[];
  bytes: number;
  /** 最近一次写入；没有可用文件时为 null。 */
  lastAt: string | null;
};

/**
 * 列目录：这一台机器的 `var/trace` 里有什么。
 *
 * 阅览器要的是「文件夹里有什么」，不是「跑过几回合」——所以这里只 stat，不解析行；
 * 回合与事件按需再读。空目录不算一局，避免把手工建的空文件夹显示成局。
 */
export async function listTraceFiles(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ dir: string; games: TraceGameEntry[] }> {
  const root = traceRoot(env);
  const games: TraceGameEntry[] = [];
  for (const game of await listGameDirs(root)) {
    const names = (await listDir(game.dir))
      .filter((name) => traceDayOf(name) !== undefined)
      .sort(compareTraceFiles);
    if (names.length === 0) {
      continue;
    }
    const files: TraceFileEntry[] = [];
    let bytes = 0;
    let lastAt: string | null = null;
    for (const name of names) {
      const info = await stat(join(game.dir, name)).catch(() => undefined);
      const day = traceDayOf(name);
      if (info === undefined || day === undefined || !info.isFile()) {
        continue;
      }
      const modifiedAt = info.mtime.toISOString();
      files.push({ name, day, bytes: info.size, modifiedAt });
      bytes += info.size;
      if (lastAt === null || modifiedAt > lastAt) {
        lastAt = modifiedAt;
      }
    }
    if (files.length > 0) {
      games.push({ user: game.user, slug: game.slug, files, bytes, lastAt });
    }
  }
  // 最近写过的局排前面：阅览器默认打开的就是它。
  games.sort((left, right) => (right.lastAt ?? "").localeCompare(left.lastAt ?? ""));
  return { dir: root, games };
}

/** 目录里的局：`<user>/<gameSlug>`；`gameSlug` 可带 `user/` 前缀消歧。 */
async function listGameDirs(
  root: string,
  gameRef?: string,
): Promise<{ user: string; slug: string; dir: string }[]> {
  const trimmed = gameRef?.trim();
  const slash = trimmed === undefined ? -1 : trimmed.indexOf("/");
  const wantedUser =
    trimmed !== undefined && slash > 0 ? safeDir(trimmed.slice(0, slash)) : undefined;
  const wantedSlug =
    trimmed === undefined || trimmed.length === 0
      ? undefined
      : safeDir(slash > 0 ? trimmed.slice(slash + 1) : trimmed);
  const users = wantedUser === undefined ? await listDir(root) : [wantedUser];
  const games: { user: string; slug: string; dir: string }[] = [];
  for (const user of users) {
    const userDir = join(root, user);
    const slugs = wantedSlug === undefined ? await listDir(userDir) : [wantedSlug];
    for (const slug of slugs) {
      games.push({ user, slug, dir: join(userDir, slug) });
    }
  }
  return games;
}

async function traceFiles(query: TraceQuery): Promise<string[]> {
  const root = traceRoot();
  const files: string[] = [];
  for (const game of await listGameDirs(root, query.gameSlug)) {
    const names = (await listDir(game.dir))
      .filter((name) => traceDayOf(name) !== undefined)
      .sort(compareTraceFiles);
    for (const name of names) {
      const day = traceDayOf(name);
      if (day === undefined || (query.since !== undefined && day < query.since)) {
        continue;
      }
      files.push(join(game.dir, name));
    }
  }
  return files;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function readLines(files: readonly string[]): Promise<TraceLine[]> {
  const lines: TraceLine[] = [];
  for (const file of files) {
    let raw: string;
    try {
      const buffer = await readFile(file);
      raw = file.endsWith(".gz")
        ? (await gunzipAsync(buffer)).toString("utf8")
        : buffer.toString("utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n")) {
      const parsed = safeParseLine(line);
      if (parsed) {
        lines.push(parsed);
      }
    }
  }
  return lines;
}

function summarize(lines: readonly TraceLine[]): TraceTurnSummary[] {
  const byTurn = new Map<string, TraceTurnSummary>();
  for (const line of lines) {
    let summary = byTurn.get(line.turnId);
    if (!summary) {
      summary = {
        turnId: line.turnId,
        gameSlug: line.gameSlug,
        turnKind: line.turnKind,
        startedAt: "",
        llmCalls: 0,
        llmErrors: 0,
        actions: [],
        failedPhases: [],
        promptTokens: 0,
        completionTokens: 0,
      };
      byTurn.set(line.turnId, summary);
    }
    // 起始时间取这一回合里最早的可读时间：首行的 `at` 万一被写坏，后面几行仍然能给出顺序。
    const at = timestampOf(line.at);
    if (at !== "" && (summary.startedAt === "" || at < summary.startedAt)) {
      summary.startedAt = at;
    }
    switch (line.event) {
      case "turn_start":
        summary.label = line.label;
        summary.actorName = line.actorName;
        summary.stageName = line.stageName;
        break;
      case "turn_end":
        summary.ok = line.ok;
        summary.loopSuccess = line.loopSuccess;
        break;
      case "llm_call":
        summary.llmCalls += 1;
        break;
      case "llm_result":
        if (line.error) {
          summary.llmErrors += 1;
        }
        summary.promptTokens += line.usage?.promptTokens ?? 0;
        summary.completionTokens += line.usage?.completionTokens ?? 0;
        break;
      case "plan":
        summary.actions = planActionKinds(line.actions);
        break;
      case "applied":
        if (!summary.actions.includes(line.actionKind)) {
          summary.actions.push(line.actionKind);
        }
        break;
      case "rejected":
        summary.rejected = line.reason;
        break;
      case "phase":
        if (line.status === "failed") {
          summary.failedPhases.push(line.name);
        }
        break;
      default:
        break;
    }
  }
  return [...byTurn.values()];
}

/**
 * 行里的时间只用来排序与展示，读侧又不对文件做校验，所以这里统一成字符串。
 *
 * `at: 1` 这类脏值一律当空：不 `new Date(1)` 编一个 1970 年出来，也不拿它排序。
 * 空值会在回合汇总时被同回合其它行的时间补上；整回合都不可读时才留空。
 */
function timestampOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function planActionKinds(actions: unknown): string[] {
  if (!Array.isArray(actions)) {
    return [];
  }
  return actions.flatMap((action) =>
    typeof action === "object" && action !== null && "kind" in action
      ? [String((action as { kind: unknown }).kind)]
      : [],
  );
}

/**
 * 回合摘要，按发生时间升序；`limit` 取最近 N 个回合。
 *
 * 排序不能省：文件是按「局 → 日期」读的，跨局时行序不是时间序。先按 `startedAt` 排再切尾，
 * 否则「最近 N 个回合」会变成「某几个局的回合」。
 */
export async function listTurns(query: TraceQuery = {}): Promise<TraceTurnSummary[]> {
  const turns = summarize(await readLines(await traceFiles(query))).sort((left, right) =>
    left.startedAt.localeCompare(right.startedAt),
  );
  return query.limit === undefined ? turns : turns.slice(-query.limit);
}

/** 一个回合的完整事件链；找不到时返回空数组。 */
export async function readTurn(turnId: string, query: TraceQuery = {}): Promise<TraceLine[]> {
  const lines = await readLines(await traceFiles(query));
  return lines.filter((line) => line.turnId === turnId);
}

/** 最近 N 条事件（跨回合，按时间顺序），用于「刚刚发生了什么」。 */
export async function tailEvents(query: TraceQuery & { limit: number }): Promise<TraceLine[]> {
  const lines = await readLines(await traceFiles(query));
  return lines.slice(-query.limit);
}

/** 跨回合聚合：按事件、拒绝原因、阶段、工具统计，供 agent 做批量分析。 */
export async function traceStats(query: TraceQuery = {}): Promise<TraceStats> {
  const lines = await readLines(await traceFiles(query));
  const turns = summarize(lines);
  const stats: TraceStats = {
    turns: turns.length,
    ok: turns.filter((turn) => turn.ok === true).length,
    failed: turns.filter((turn) => turn.ok === false).length,
    events: {},
    rejections: {},
    llm: { calls: 0, errors: 0, promptTokens: 0, completionTokens: 0 },
    tools: {},
    phases: {},
  };
  const bump = (bucket: Record<string, number>, key: string): void => {
    bucket[key] = (bucket[key] ?? 0) + 1;
  };
  for (const line of lines) {
    bump(stats.events, line.event);
    if (line.event === "rejected") {
      bump(stats.rejections, line.code);
    }
    if (line.event === "phase") {
      bump(stats.phases, `${line.name}:${line.status}`);
    }
    if (line.event === "llm_result") {
      stats.llm.calls += 1;
      if (line.error) {
        stats.llm.errors += 1;
      }
      stats.llm.promptTokens += line.usage?.promptTokens ?? 0;
      stats.llm.completionTokens += line.usage?.completionTokens ?? 0;
      for (const call of line.toolCalls ?? []) {
        bump(stats.tools, call.function.name);
      }
    }
  }
  return stats;
}

export type TraceGcOptions = {
  gameSlug?: string;
  /** 直接删除而不是压缩归档。 */
  delete?: boolean;
  /** 只报告，不动文件。 */
  dryRun?: boolean;
};

export type TraceGcResult = {
  compressed: string[];
  deleted: string[];
  skipped: string[];
};

/**
 * 轨迹保留策略：老文件压缩为 `.jsonl.gz`（默认）或直接删除。
 *
 * 压缩是默认动作，因为轨迹的用途就是事后复读与跨局分析——删掉就没了；
 * 读取侧透明支持 `.jsonl.gz`，所以归档后 `trace list/show/stats` 照常工作。
 * `before` 为 YYYYMMDD：早于该日期的文件进入归档；当天与前一天的保留由调用方决定。
 */
export async function gcTrace(
  before: string,
  options: TraceGcOptions = {},
): Promise<TraceGcResult> {
  const root = traceRoot();
  const result: TraceGcResult = { compressed: [], deleted: [], skipped: [] };
  const games = await listGameDirs(root, options.gameSlug);

  for (const game of games) {
    const dir = game.dir;
    const names = await listDir(dir);
    for (const name of names) {
      const day = traceDayOf(name);
      if (day === undefined || day >= before) {
        continue;
      }
      const file = join(dir, name);
      if (options.delete) {
        if (!options.dryRun) {
          await unlink(file);
        }
        result.deleted.push(file);
        continue;
      }
      if (name.endsWith(".gz")) {
        result.skipped.push(file);
        continue;
      }
      if (!options.dryRun) {
        await writeFile(`${file}.gz`, await gzipAsync(await readFile(file)));
        await unlink(file);
      }
      result.compressed.push(file);
    }
    if (!options.dryRun && (await listDir(dir)).length === 0) {
      await rm(dir, { recursive: true, force: true });
      const userDir = dirname(dir);
      if ((await listDir(userDir)).length === 0) {
        await rm(userDir, { recursive: true, force: true });
      }
    }
  }
  return result;
}

/** 用足够的反引号包住原始文本，避免 prompt 里的标题与列表被当成外层 Markdown。 */
export function markdownFence(value: string, language = "text"): string {
  const runs = value.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${value.replace(/\n+$/, "")}\n${fence}`;
}

/** 外层小节标题统一留出空行，原始内容交给 fence。 */
function pushSection(out: string[], heading: string, body?: string): void {
  out.push("", heading, "");
  if (body !== undefined) {
    out.push(body);
  }
}

/** 一个回合事件的人读视图：派生自同一份 JSONL，允许按需落盘审阅。 */
export function renderTurnText(events: readonly TraceLine[]): string {
  const first = events[0];
  if (!first) {
    return "";
  }
  const start = events.find((line) => line.event === "turn_start");
  const out: string[] = [
    `# ${start?.event === "turn_start" ? start.label : first.turnKind} · ${first.turnKind} · ${first.at}`,
    "",
    `game: ${first.gameSlug} (${first.gameId})  turn: ${first.turnId}`,
  ];
  if (start?.event === "turn_start") {
    const entity = [start.actorName, start.stageName].filter(Boolean).join(" @ ");
    if (entity) {
      out.push(`实体: ${entity}`);
    }
    if (start.contentVersion) {
      out.push(`内容版本: ${start.contentVersion}`);
    }
  }

  let planIndex = 0;
  let appliedIndex = 0;
  let rejectedIndex = 0;
  let nameLeakIndex = 0;
  let nameAuditIndex = 0;
  let observationIndex = 0;
  let phaseIndex = 0;
  let dispatchIndex = 0;

  for (const line of events) {
    switch (line.event) {
      case "turn_start":
        break;
      case "llm_call": {
        const attempt = line.attempt === undefined ? "" : `（第 ${line.attempt} 次尝试）`;
        out.push(
          "",
          `## 第 ${line.iteration} 次迭代 · LLM 请求 · ${line.site}${attempt}`,
          "",
          settingsText(line.settings),
          "",
          `tools: ${line.tools.map((tool) => tool.function.name).join(", ") || "无"}`,
        );
        pushSection(
          out,
          `### 第 ${line.iteration} 次迭代 · 上下文消息`,
          markdownFence(
            getBufferString(line.messages, {
              systemPrefix: "system",
              humanPrefix: "human",
              aiPrefix: "ai",
              toolPrefix: "tool",
              renderToolCalls: true,
              separator: "\n\n---\n\n",
            }),
          ),
        );
        if (line.inputMessage.length > 0) {
          pushSection(
            out,
            `### 第 ${line.iteration} 次迭代 · 任务提示词（追加在队尾）`,
            markdownFence(line.inputMessage),
          );
        }
        break;
      }
      case "llm_result": {
        const attempt = line.attempt === undefined ? "" : `（第 ${line.attempt} 次尝试）`;
        const parts = [
          `finish: ${line.finishReason ?? "-"}`,
          line.usage
            ? `tokens ${line.usage.promptTokens}/${line.usage.completionTokens}`
            : "tokens -",
          line.elapsedMs === undefined ? undefined : `${line.elapsedMs}ms`,
          line.queuedMs === undefined ? undefined : `排队 ${Math.round(line.queuedMs)}ms`,
          line.contextUsageRatio === undefined || line.contextUsageRatio === null
            ? undefined
            : `ctx ${Math.round(line.contextUsageRatio * 100)}%`,
        ].filter(Boolean);
        out.push("", `## 第 ${line.iteration} 次迭代 · LLM 响应${attempt}`, "", parts.join(" | "));
        if (line.error) {
          pushSection(
            out,
            `### 第 ${line.iteration} 次迭代 · 错误${attempt}`,
            markdownFence(
              `[${line.error.kind}] ${line.error.message}${line.error.retryable ? "（可重试）" : ""}`,
            ),
          );
        }
        if (line.content) {
          pushSection(
            out,
            `### 第 ${line.iteration} 次迭代 · 响应正文${attempt}`,
            markdownFence(line.content),
          );
        }
        if (line.reasoningContent) {
          pushSection(
            out,
            `### 第 ${line.iteration} 次迭代 · 推理内容${attempt}`,
            markdownFence(line.reasoningContent),
          );
        }
        if ((line.toolCalls ?? []).length > 0) {
          pushSection(
            out,
            `### 第 ${line.iteration} 次迭代 · 工具调用${attempt}`,
            markdownFence(
              (line.toolCalls ?? [])
                .map((call) => `${call.function.name} ${call.function.arguments}`)
                .join("\n"),
              "json",
            ),
          );
        }
        break;
      }
      case "plan":
        pushSection(
          out,
          `## 计划 · ${++planIndex}`,
          markdownFence(JSON.stringify(line.actions, null, 2), "json"),
        );
        break;
      case "applied":
        pushSection(
          out,
          `## 落账 · ${line.actionKind} · ${++appliedIndex}`,
          markdownFence(line.feedback ?? ""),
        );
        break;
      case "rejected":
        pushSection(
          out,
          `## 被拒 · ${++rejectedIndex}`,
          markdownFence(`${line.code}: ${line.reason}`),
        );
        break;
      case "name_leak":
        pushSection(
          out,
          `## 名字泄漏 · ${++nameLeakIndex}`,
          markdownFence(
            [
              `[${line.severity}] ${line.observerName} · #${line.messageSequence} ${line.messageKind ?? line.messageType}${line.part === "tool_calls" ? "（toolCalls）" : ""}${line.communicationKind ? ` · ${line.communicationKind}` : ""}${line.inDialogue ? " · 台词内" : ""}`,
              `真名「${line.matchedName}」`,
              line.excerpt,
            ].join("\n"),
          ),
        );
        break;
      case "name_audit_alert":
        pushSection(
          out,
          `## 名字审计结构告警 · ${++nameAuditIndex}`,
          markdownFence(
            [
              `[${line.code}] ${line.observerName} · #${line.messageSequence} ${line.messageKind ?? line.messageType}`,
              `${line.detail}${line.missing.length > 0 ? `（缺少：${line.missing.join("、")}）` : ""}`,
            ].join("\n"),
          ),
        );
        break;
      case "observed": {
        const header = [
          line.via,
          line.kind,
          line.sourceActorName ? `来源 ${line.sourceActorName}` : undefined,
        ]
          .filter(Boolean)
          .join(" · ");
        pushSection(out, `## 观察 · ${++observationIndex}`, header);
        if (line.content) {
          out.push("", markdownFence(line.content));
        }
        for (const [index, recipient] of (line.recipients ?? []).entries()) {
          pushSection(
            out,
            `### 收件人 · ${observationIndex}.${index + 1} · ${recipient.actorName}`,
            markdownFence(recipient.content),
          );
        }
        break;
      }
      case "phase":
        pushSection(
          out,
          `## 子阶段 · ${++phaseIndex}`,
          markdownFence(
            `${line.name}: ${line.status}${line.actorName ? ` (${line.actorName})` : ""}${phaseDetailText(line.detail)}`,
          ),
        );
        break;
      case "dispatch":
        pushSection(
          out,
          `## 推进 · ${++dispatchIndex} · ${line.actorName}`,
          markdownFence(
            [
              `期望名次: ${line.expectedPosition ?? "无"}`,
              `实际名次: ${line.actualPosition ?? "不在回合顺位上"}`,
              `一致: ${line.followed === null ? "无从判断" : String(line.followed)}`,
            ].join("\n"),
          ),
        );
        break;
      case "turn_end":
        out.push(
          "",
          "## 结束",
          "",
          `ok: ${line.ok}${line.loopSuccess === undefined ? "" : ` | loop: ${line.loopSuccess}`}`,
        );
        break;
    }
  }
  return `${out.join("\n")}\n`;
}

/**
 * 把一个回合的轨迹拆成「总览 + 每个 request/response 一个 Markdown」。
 *
 * 迭代文件只放该次 LLM 调用的请求与响应；计划、落账、观察等结果放总览，
 * 避免一次请求文件被后续事件撑成大杂烩。
 */
export function renderTurnFiles(events: readonly TraceLine[]): { name: string; text: string }[] {
  const opening = events.find((line) => line.event === "turn_start");
  const iterations = new Map<string, TraceLine[]>();
  for (const line of events) {
    if (line.event !== "llm_call" && line.event !== "llm_result") {
      continue;
    }
    const key = `${line.iteration}:${line.attempt ?? 1}`;
    const group = iterations.get(key) ?? [];
    group.push(line);
    iterations.set(key, group);
  }

  const files: { name: string; text: string }[] = [
    {
      name: "00-turn.md",
      text: renderTurnText(
        events.filter((line) => line.event !== "llm_call" && line.event !== "llm_result"),
      ),
    },
  ];
  for (const [index, group] of [...iterations.values()].entries()) {
    const first = group[0];
    if (!first || (first.event !== "llm_call" && first.event !== "llm_result")) {
      continue;
    }
    const attempt = first.attempt ?? 1;
    const suffix = attempt > 1 ? `-attempt-${String(attempt).padStart(2, "0")}` : "";
    const name = `${String(index + 1).padStart(2, "0")}-iteration-${String(first.iteration).padStart(2, "0")}${suffix}-request-response.md`;
    const iterationEvents = opening ? [opening, ...group] : group;
    files.push({ name, text: renderTurnText(iterationEvents) });
  }
  return files;
}

/** 子阶段 detail 展开；人读视图里要能看出落账了几条、为什么没落。 */
function phaseDetailText(detail: unknown): string {
  if (detail === undefined || detail === null) {
    return "";
  }
  if (typeof detail !== "object") {
    return `\n  ${String(detail)}`;
  }
  const entries = Object.entries(detail as Record<string, unknown>);
  if (entries.length === 0) {
    return "";
  }
  return `\n${entries.map(([key, value]) => `  ${key}: ${describeDetailValue(value)}`).join("\n")}`;
}

function describeDetailValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "-";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function settingsText(settings: {
  model: string | null;
  thinking: boolean;
  toolChoice: string;
  reasoningEffort: string | null;
  temperature: number | null;
  maxTokens: number | null;
}): string {
  return [
    `model: ${settings.model ?? "provider 默认"}`,
    `thinking: ${settings.thinking ? "on" : "off"}`,
    `toolChoice: ${settings.toolChoice}`,
    `reasoningEffort: ${settings.reasoningEffort ?? "-"}`,
    `temperature: ${settings.temperature ?? "-"}`,
    `maxTokens: ${settings.maxTokens ?? "-"}`,
  ].join(" | ");
}

/** 事件目录的自述视图：字段与语义以代码为准，这里只是给 CLI 打印。 */
export function traceSchema(): { version: number; dir: string; events: Record<string, string> } {
  return {
    version: TRACE_VERSION,
    dir: traceRoot(),
    events: {
      turn_start: "回合开始：谁、在哪、内容版本",
      turn_end: "回合结束：ok / loopSuccess",
      llm_call: "一次 LLM 请求：生成参数、工具定义、任务提示词、上下文消息",
      llm_result: "一次 LLM 响应：正文、推理、tool_calls、usage、耗时、错误",
      plan: "交给落账层的计划动作列表（含兜底；被拒也留）",
      applied: "实际落账的动作与反馈",
      rejected: "计划被拒：code 可聚合，reason 为可读原因",
      name_leak: "actor 记忆中出现未获知的真名：观察者、真名、严重度、台词事件与上下文",
      name_audit_alert: "名字审计的结构告警：沟通观察缺少台词定位信息，或非沟通观察误带台词字段",
      observed: "观察写入：去向、发起者、每个收件人实际看到的正文",
      phase: "子阶段结果：death / drop / affix / appearance",
    },
  };
}
