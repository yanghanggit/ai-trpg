/**
 * 整轮运行的库级闸门：同一个 `TEST_DATABASE_URL` 一次只允许一套用例在用。
 *
 * 两个进程同时跑会各自建库、各自迁库，表现成「跑得极慢 + 零星失败」，却指不出哪条用例
 * 真的坏了；更糟的是收尾时互相把对方的库删掉。所以这里占一把会话级 advisory lock：
 * 第二个进程立刻拿到明确的一句报错，而不是陪跑到超时。
 *
 * 建库与删库也归这里：收尾时把本次运行建的各 worker 库全部收回，启动时再清一遍崩溃留下的。
 */

import { Client } from "pg";
import { assertLocalDatabase } from "../src/db/maintenance";
import "../src/db/env";

/** 认的是「这一批测试」，不是库名：换库也还是同一把锁。 */
const RUN_LOCK_KEY = 740_213_905;

/** 测试库名前缀；`setup-test-database.ts` 用它认领自己建的库。 */
export const TEST_DATABASE_PREFIX = "vitest_";

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** 本次运行建过的库：启动时按前缀认领，不靠进程记得。 */
async function dropTestDatabases(client: Client): Promise<void> {
  const rows = await client.query<{ datname: string }>(
    "select datname from pg_database where datname like $1",
    [`${TEST_DATABASE_PREFIX}%`],
  );
  for (const { datname } of rows.rows) {
    await client.query(`drop database if exists ${quoteIdent(datname)} with (force)`);
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!databaseUrl) {
    // 没配测试库时库用例自己跳过整组，这里没有要守的东西。
    return async () => {};
  }
  assertLocalDatabase(databaseUrl);

  const client = new Client({
    connectionString: databaseUrl,
    application_name: "ai-trpg-test-gate",
  });
  await client.connect();

  const locked = await client.query<{ ok: boolean }>(
    `select pg_try_advisory_lock(${RUN_LOCK_KEY}) as ok`,
  );
  if (locked.rows[0]?.ok !== true) {
    await client.end();
    throw new Error(
      "另一个测试进程正占用同一个 TEST_DATABASE_URL：等它跑完再启动，或把 TEST_DATABASE_URL 指向另一个库",
    );
  }

  await dropTestDatabases(client);

  return async () => {
    await dropTestDatabases(client);
    await client.query(`select pg_advisory_unlock(${RUN_LOCK_KEY})`);
    await client.end();
  };
}
