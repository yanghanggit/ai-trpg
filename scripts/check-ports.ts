/**
 * 端口单一来源守卫：端口数字只允许出现在 packages/shared 与文档/示例中。
 * 其它位置一律从 @ai-trpg/shared 引用，避免文档、脚本、运行时各说各话。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sharedFile = "packages/shared/src/index.ts";

const sharedSource = readFileSync(path.join(root, sharedFile), "utf8");
const expectedPorts = ["SERVER", "WEB", "MOCK", "ADMIN", "EMBEDDING"];
const ports = [...sharedSource.matchAll(/DEFAULT_(\w+)_PORT\s*=\s*(\d+)/g)];
const values = ports.map((match) => match[2]);
const names = ports.map((match) => match[1]);

if (
  names.length !== expectedPorts.length ||
  new Set(values).size !== expectedPorts.length ||
  expectedPorts.some((name) => !names.includes(name))
) {
  console.error(`❌ ${sharedFile} 需要 ${expectedPorts.join(" / ")} 五个不同的默认端口`);
  process.exit(1);
}

const portNumbers = values;

const allowed = [sharedFile, "scripts/check-ports.ts", ".env.example", "README.md", "docs/"];

const ignoredDirs = new Set([
  "node_modules",
  "dist",
  ".git",
  "coverage",
  ".vite",
  ".idea",
  // 编辑器插件生成的统计报告，跟着 lint:md 的排除走。
  ".VSCodeCounter",
]);
const ignoredFiles = new Set([
  "pnpm-lock.yaml",
  "packages/api-client/openapi.json",
  "packages/api-client/src/schema.d.ts",
]);
const scannedExtensions = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".html",
  ".css",
  ".md",
  ".yaml",
  ".yml",
]);

function isAllowed(relativePath: string): boolean {
  return allowed.some((entry) =>
    entry.endsWith("/") ? relativePath.startsWith(entry) : relativePath === entry,
  );
}

const violations: string[] = [];

function walk(directory: string): void {
  for (const name of readdirSync(directory)) {
    const absolutePath = path.join(directory, name);
    const relativePath = path.relative(root, absolutePath).split(path.sep).join("/");

    if (statSync(absolutePath).isDirectory()) {
      if (!ignoredDirs.has(name)) {
        walk(absolutePath);
      }
      continue;
    }

    if (ignoredFiles.has(relativePath) || isAllowed(relativePath)) {
      continue;
    }
    if (!scannedExtensions.has(path.extname(relativePath))) {
      continue;
    }

    const lines = readFileSync(absolutePath, "utf8").split("\n");
    lines.forEach((line, index) => {
      for (const port of portNumbers) {
        if (new RegExp(`\\b${port}\\b`).test(line)) {
          violations.push(`${relativePath}:${index + 1}  硬编码端口 ${port}`);
        }
      }
    });
  }
}

walk(root);

if (violations.length > 0) {
  console.error("❌ 发现硬编码端口，请改为从 @ai-trpg/shared 引用：");
  for (const violation of violations) {
    console.error(`   ${violation}`);
  }
  process.exit(1);
}

console.log(`✅ 端口唯一来源检查通过（${portNumbers.join(" / ")}）`);
