/** 提示词站点清单（开发期工具，不调用模型）；参数与退出码以 `--help` 为准。 */

import { join } from "node:path";
import { checkPromptSites } from "../src/prompt-audit/prompt-sites-check";
import {
  formatRows,
  type PromptLayer,
  type PromptSiteRow,
  promptSiteRows,
  sortRows,
} from "../src/prompt-audit/prompt-sites-report";

const SERVER_ROOT = join(import.meta.dirname, "..");

const LAYERS: readonly PromptLayer[] = ["task", "system", "inject", "tools"];

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

function printHelp(): void {
  console.log(`用法：prompts:list [选项]

  --layer <层,层>  只列这些层（${LAYERS.join(" / ")}）
  --json           输出 JSON（行数组）
  --check          核对登记表与源码；有问题时逐条打印并以 1 退出
  -h, --help       显示本帮助

退出码：0 干净；1 登记与代码不一致；2 用法错误。`);
}

function parseLayers(): readonly PromptLayer[] | undefined {
  const raw = option("--layer");
  if (raw === undefined) {
    return undefined;
  }
  const wanted = raw
    .split(",")
    .map((layer) => layer.trim())
    .filter((layer) => layer.length > 0);
  const invalid = wanted.filter((layer) => !LAYERS.includes(layer as PromptLayer));
  if (invalid.length > 0 || wanted.length === 0) {
    console.error(`未知的层：${raw}；可用：${LAYERS.join(" / ")}`);
    process.exitCode = 2;
    return undefined;
  }
  return wanted as PromptLayer[];
}

function main(): void {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printHelp();
    return;
  }
  // 先解析参数：用法错误不该被后面的核对结果盖掉。
  const layers = parseLayers();
  if (process.exitCode === 2) {
    return;
  }

  if (process.argv.includes("--check")) {
    const check = checkPromptSites(SERVER_ROOT);
    if (check.problems.length === 0) {
      console.log(`登记表与源码一致：${check.sites} 个构造点、${check.injections} 条注入`);
      return;
    }
    for (const problem of check.problems) {
      console.error(problem);
    }
    process.exitCode = 1;
    return;
  }

  const filter = (rows: readonly PromptSiteRow[]): readonly PromptSiteRow[] =>
    layers === undefined ? rows : rows.filter((row) => layers.includes(row.layer));
  const rows = sortRows(filter(promptSiteRows()));

  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (rows.length === 0) {
    console.log("没有匹配的提示词站点");
    return;
  }
  console.log(formatRows(rows));
}

main();
