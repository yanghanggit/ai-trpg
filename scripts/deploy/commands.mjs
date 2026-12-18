/** 部署准备复用的 pnpm 命令与输出解析。 */
import { spawnSync } from "node:child_process";
import { classifyDbCheckFailure, classifyEmbeddingCheckFailure } from "./checks.mjs";

export const PREPARE_STEPS = [
  { name: "安装依赖", command: "install", args: ["--frozen-lockfile"] },
  { name: "应用数据库迁移", command: "db:migrate", args: [] },
  { name: "检查数据库与 pgvector", command: "db:check", args: [] },
  { name: "预置 embedding 模型", command: "embedding:download", args: [] },
  { name: "构建生产产物", command: "build", args: [] },
];

export function pnpmExecutable() {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

export function runPnpm(script, args, root, { capture = false } = {}) {
  const result = spawnSync(pnpmExecutable(), [script, ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: capture ? "pipe" : "inherit",
  });
  return {
    status: result.status,
    signal: result.signal,
    error: result.error,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
  };
}

export function parseJsonOutput(text) {
  if (typeof text !== "string" || text.trim() === "") {
    return undefined;
  }
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // pnpm 可能在 JSON 前打印一行 `$ ...` 脚本回显；去掉前后噪声再试一次。
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end <= start) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function outputMessage(result) {
  const parsedStderr = parseJsonOutput(result.stderr);
  if (typeof parsedStderr?.error === "string") {
    return parsedStderr.error;
  }
  const parsedStdout = parseJsonOutput(result.stdout);
  if (typeof parsedStdout?.error === "string") {
    return parsedStdout.error;
  }
  return result.stderr.trim() || result.stdout.trim() || `退出码 ${result.status ?? "未知"}`;
}

export function checkDatabase(root) {
  const result = runPnpm("db:check", [], root, { capture: true });
  if (result.error) {
    return {
      status: "fail",
      name: "数据库与 pgvector",
      message: `无法执行 pnpm db:check：${result.error.message}`,
      hint: "确认已安装 pnpm 并运行过 pnpm install",
    };
  }
  if (result.status !== 0) {
    const message = outputMessage(result);
    return {
      status: "fail",
      name: "数据库与 pgvector",
      message,
      hint: classifyDbCheckFailure(message),
    };
  }
  const payload = parseJsonOutput(result.stdout);
  if (payload?.ok !== true) {
    return {
      status: "fail",
      name: "数据库与 pgvector",
      message: "pnpm db:check 输出无法解析",
      hint: "直接运行 pnpm db:check 查看详情",
    };
  }
  if (!payload.pgvectorVersion) {
    return {
      status: "fail",
      name: "数据库与 pgvector",
      message: "pgvector 未安装或未启用",
      hint: "安装与 PostgreSQL 主版本匹配的 pgvector，用有权限账号预置 CREATE EXTENSION IF NOT EXISTS vector，再运行 pnpm db:migrate",
    };
  }
  return {
    status: "ok",
    name: "数据库与 pgvector",
    message: `${payload.database} · ${payload.serverVersion} · pgvector ${payload.pgvectorVersion}`,
  };
}

export function checkEmbeddingModel(root) {
  const result = runPnpm("embedding:check", [], root, { capture: true });
  if (result.error) {
    return {
      status: "fail",
      name: "embedding 模型缓存",
      message: `无法执行 pnpm embedding:check：${result.error.message}`,
      hint: "确认已安装 pnpm 并运行过 pnpm install",
    };
  }
  if (result.status !== 0) {
    const message = outputMessage(result);
    return {
      status: "fail",
      name: "embedding 模型缓存",
      message,
      hint: classifyEmbeddingCheckFailure(),
    };
  }
  const payload = parseJsonOutput(result.stdout);
  if (payload?.ok !== true) {
    return {
      status: "fail",
      name: "embedding 模型缓存",
      message: "pnpm embedding:check 输出无法解析",
      hint: "直接运行 pnpm embedding:check 查看详情",
    };
  }
  const rerank = payload.rerankModel
    ? ` · rerank ${payload.rerankModel} · ${payload.rerankDtype}`
    : "";
  return {
    status: "ok",
    name: "embedding 模型缓存",
    message: `${payload.model} · ${payload.dtype}${rerank} · ${payload.cacheDir}`,
  };
}
