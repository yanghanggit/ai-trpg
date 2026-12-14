/**
 * 用例分档：按「这个文件要不要数据库」把 server 的用例分成两档。
 *
 * 档位不写死在清单里，而是从用例自己声明的 `TEST_DATABASE_URL` 推出来——清单会腐坏，
 * 声明不会：新增用例只要照着现有写法读那个变量，就自动落进库档。纯逻辑那一档因此
 * 永远能在没有数据库、没有 `TEST_DATABASE_URL` 的机器上跑完。
 *
 * 用法：node scripts/test-subset.mjs <unit|db> [vitest 参数…]
 */

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverRoot = fileURLToPath(new URL("..", import.meta.url));
const testDir = path.join(serverRoot, "test");

/** 用例声明「我要数据库」的唯一记号。 */
const DB_MARKER = "TEST_DATABASE_URL";

const tiers = { unit: [], db: [] };
for (const name of readdirSync(testDir).sort()) {
  if (!name.endsWith(".test.ts")) {
    continue;
  }
  const source = readFileSync(path.join(testDir, name), "utf8");
  tiers[source.includes(DB_MARKER) ? "db" : "unit"].push(path.join("test", name));
}

const tier = process.argv[2];
if (!Object.hasOwn(tiers, tier ?? "")) {
  console.error(
    `❌ 用法：node scripts/test-subset.mjs <${Object.keys(tiers).join("|")}> [vitest 参数…]`,
  );
  process.exit(1);
}
if (tiers[tier].length === 0) {
  console.error(`❌ ${tier} 档没有用例`);
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  [
    path.join(serverRoot, "node_modules", "vitest", "vitest.mjs"),
    "run",
    ...process.argv.slice(3),
    ...tiers[tier],
  ],
  {
    cwd: serverRoot,
    stdio: "inherit",
    // 纯逻辑那一档不该因为这台机器没有数据库就跑不起来：把库地址清掉，setup 就不碰库了。
    env: tier === "unit" ? { ...process.env, TEST_DATABASE_URL: "" } : process.env,
  },
);
process.exit(result.status ?? 1);
