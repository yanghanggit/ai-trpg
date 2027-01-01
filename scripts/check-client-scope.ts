/**
 * 客户端范围守卫：web 读观看者投影与 `stage-map`（世界状态），不读控制面。
 *
 * 判据是请求路径：`/state`、`/memory`、`/traces` 带着 prompt、记忆与全量内部结构，
 * 它们的读者是管理后台与开发期 CLI。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const webSrc = path.join(root, "apps/web/src");

/** 控制面端点：按字符串字面量的结尾判定，避免命中 `state` 这类普通变量名。 */
const FORBIDDEN = [
  "/state",
  "/memory",
  "/name-leaks",
  "/probe",
  "/traces",
  "/compact",
  "/story",
  "/log",
  // 绑定/释放座位是控制面的事：建局时服务端自己绑好，玩家端不该出现这个入口。
  "/control",
];

const violations: string[] = [];

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const absolute = path.join(directory, name);
    if (statSync(absolute).isDirectory()) {
      return listSourceFiles(absolute);
    }
    return /\.(?:ts|tsx)$/.test(absolute) ? [absolute] : [];
  });
}

/** 取出源码里所有引号字符串的内容（单引号、双引号、反引号）。 */
function stringLiteralsOf(source: string): string[] {
  return [...source.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].flatMap((match) =>
    match[2] === undefined ? [] : [match[2]],
  );
}

for (const file of listSourceFiles(webSrc)) {
  const relative = path.relative(root, file).split(path.sep).join("/");
  for (const literal of stringLiteralsOf(readFileSync(file, "utf8"))) {
    for (const endpoint of FORBIDDEN) {
      if (literal.endsWith(endpoint)) {
        violations.push(`${relative} 引用了控制面路径 ${endpoint}`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error("❌ 玩家端读到了控制面端点，请把它放进 apps/admin：");
  for (const violation of violations) {
    console.error(`   ${violation}`);
  }
  process.exit(1);
}

console.log("✅ 客户端范围检查通过（web 不读控制面的写入口与内部结构）");
