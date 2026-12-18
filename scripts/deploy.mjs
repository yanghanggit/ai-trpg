#!/usr/bin/env node
/**
 * 从 0 部署的预检与准备入口。
 *
 * 用 .mjs 以保证 pnpm install 之前也能运行；只做仓库内步骤，
 * 不装系统包、不写 .env、不调用 db:demo/seed、不启动常驻进程。
 */
import { DEPLOY_USAGE, DeployUsageError, parseDeployArgs } from "./deploy/args.mjs";
import { evaluateBaseFindings, resolveServicePorts, summarizeFindings } from "./deploy/checks.mjs";
import { checkDatabase, checkEmbeddingModel, PREPARE_STEPS, runPnpm } from "./deploy/commands.mjs";
import {
  findRepoRoot,
  isPortOccupied,
  loadDeployEnv,
  nodeModulesExists,
  readPackageEngines,
  readSharedPorts,
  readTotalMemoryBytes,
} from "./deploy/env.mjs";

const STATUS_SYMBOL = { ok: "✓", warn: "!", fail: "✗" };

const NEXT_STEPS = `部署准备完成。接下来手工执行（详见 README「从 0 部署」）：
  1. 启动 embedding 服务：pnpm --filter @ai-trpg/embedding-service start
     建局会按需同步知识库；也可预同步 pnpm rag:ingest --seed <内容包名>，并用 pnpm rag check --seed <内容包名> 对账
  2. 启动业务服务端：pnpm --filter @ai-trpg/server start
     把 apps/web/dist 交给 nginx / Caddy（SPA 回退，/api/ 反代到服务端）
  3. 配账号：内部验收可 pnpm db:seed（口令 123）；公网部署前必须替换为正式账号体系
  4. 常驻与备份：交给 systemd / PM2 之类托管，并自行安排 PostgreSQL 备份`;

function renderFindings(findings) {
  for (const finding of findings) {
    const symbol = STATUS_SYMBOL[finding.status] ?? "-";
    const detail = finding.message ? `：${finding.message}` : "";
    console.log(`${symbol} ${finding.name}${detail}`);
    if (finding.hint) {
      console.log(`    处理：${finding.hint}`);
    }
  }
}

function summaryLine(findings) {
  const { errors, warnings } = summarizeFindings(findings);
  if (errors > 0) {
    return `预检未通过：${errors} 项失败${warnings > 0 ? `，${warnings} 项警告` : ""}`;
  }
  return warnings > 0 ? `预检通过（${warnings} 项警告）` : "预检通过";
}

function formatDuration(ms) {
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

async function collectContext(root, envInfo) {
  const sharedPorts = readSharedPorts(root);
  const resolvedPorts = resolveServicePorts(envInfo.env, sharedPorts);
  const occupiedPorts = {};
  for (const item of resolvedPorts.ports) {
    if (await isPortOccupied(item.port)) {
      occupiedPorts[item.port] = true;
    }
  }
  return {
    sharedPorts,
    occupiedPorts,
    baseInput: {
      env: envInfo.env,
      envFileExists: envInfo.envFileExists,
      nodeVersion: process.versions.node,
      enginesNode: readPackageEngines(root),
      sharedPorts,
      totalMemoryBytes: readTotalMemoryBytes(),
      occupiedPorts,
    },
  };
}

async function runCheck(root) {
  console.log("部署预检（只读）\n");
  const envInfo = loadDeployEnv(root);
  const { baseInput } = await collectContext(root, envInfo);
  const findings = evaluateBaseFindings(baseInput);
  const dbUrlInvalid = findings.some(
    (finding) => finding.name === "DATABASE_URL" && finding.status === "fail",
  );

  if (!nodeModulesExists(root)) {
    findings.push({
      status: "fail",
      name: "依赖",
      message: "未找到 node_modules",
      hint: "先运行 pnpm install（或直接运行 pnpm deploy:prepare）；装好后重跑 pnpm deploy:check",
    });
  } else {
    if (!dbUrlInvalid) {
      findings.push(checkDatabase(root));
    }
    findings.push(checkEmbeddingModel(root));
  }

  renderFindings(findings);
  console.log(`\n${summaryLine(findings)}`);
  return summarizeFindings(findings).errors > 0 ? 1 : 0;
}

async function runPrepare(root) {
  console.log("部署准备\n");
  const envInfo = loadDeployEnv(root);
  const { baseInput } = await collectContext(root, envInfo);
  const findings = evaluateBaseFindings(baseInput);
  renderFindings(findings);

  const { errors, warnings } = summarizeFindings(findings);
  if (errors > 0) {
    console.log(`\n${summaryLine(findings)}，已中止准备。`);
    return 1;
  }
  console.log(
    warnings > 0
      ? `\n基础预检通过（${warnings} 项警告），开始准备。`
      : "\n基础预检通过，开始准备。",
  );

  const totalStarted = Date.now();
  for (const [index, step] of PREPARE_STEPS.entries()) {
    const display = ["pnpm", step.command, ...step.args].join(" ");
    console.log(`\n[${index + 1}/${PREPARE_STEPS.length}] ${step.name}：${display}`);
    const started = Date.now();
    const result = runPnpm(step.command, step.args, root);
    if (result.error || result.status !== 0) {
      const reason =
        result.error?.message ??
        (result.signal ? `被信号 ${result.signal} 终止` : `退出码 ${result.status ?? "未知"}`);
      console.error(`✗ 失败：${step.name}（${reason}）`);
      return 1;
    }
    console.log(`✓ 完成：${step.name}（${formatDuration(Date.now() - started)}）`);
  }

  console.log(
    `\n共 ${PREPARE_STEPS.length} 步完成，总耗时 ${formatDuration(Date.now() - totalStarted)}。`,
  );
  console.log(NEXT_STEPS);
  return 0;
}

async function main(argv) {
  try {
    const parsed = parseDeployArgs(argv);
    if (parsed.help) {
      console.log(DEPLOY_USAGE);
      return 0;
    }
    const root = findRepoRoot();
    return parsed.mode === "check" ? await runCheck(root) : await runPrepare(root);
  } catch (error) {
    if (error instanceof DeployUsageError) {
      console.error(`参数错误：${error.message}\n`);
      console.error("运行 pnpm deploy:check --help 查看用法。");
      return error.exitCode ?? 2;
    }
    throw error;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
