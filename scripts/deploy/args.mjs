/** 部署脚本参数解析。 */

export class DeployUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "DeployUsageError";
    this.exitCode = 2;
  }
}

export const DEPLOY_USAGE = `部署预检与准备：把仓库内的部署步骤脚本化。

用法：
  pnpm deploy:check     只读预检：Node、.env、数据库/pgvector、模型缓存与警告
  pnpm deploy:prepare   幂等准备：install → db:migrate → db:check → embedding:download → build
  pnpm deploy:check --help

不做什么：
  不安装系统软件（Node / PostgreSQL / pgvector）、不写 .env、不调用 db:demo / seed、
  不启动常驻进程、不打印密钥。

说明：
  deploy:check 可在 pnpm install 之前跑基础项；依赖未安装时会提示，数据库与模型检查需先安装依赖。
  deploy:prepare 不覆盖已有 .env；缺 .env 或 DATABASE_URL 会在开始前失败并给出处理提示。`;

const MODES = new Set(["check", "prepare"]);

export function parseDeployArgs(argv) {
  const positional = [];
  let help = false;
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new DeployUsageError(`未知选项：${arg}`);
    }
    positional.push(arg);
  }
  if (help) {
    return { mode: null, help: true };
  }
  if (positional.length === 0) {
    throw new DeployUsageError("缺少子命令：check 或 prepare");
  }
  if (positional.length > 1) {
    throw new DeployUsageError(`多余参数：${positional.slice(1).join(" ")}`);
  }
  const mode = positional[0];
  if (!MODES.has(mode)) {
    throw new DeployUsageError(`未知子命令：${mode}`);
  }
  return { mode, help: false };
}
