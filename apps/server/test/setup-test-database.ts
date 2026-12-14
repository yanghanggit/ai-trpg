/**
 * 用例文件级的库级隔离：一个 worker 进程一份测试库。
 *
 * 用例的形状普遍是「先 TRUNCATE 再种数据」，全仓共用一个测试库就只能一个文件一个文件地跑。
 * 迁移里的外键写的是 `public.…`，换 schema 挡不住互相踩，只有换库才真的隔开；
 * 建库一次几十毫秒，同一个 worker 之后的文件直接复用，摊到文件上可以忽略。
 *
 * 隔离只做一件事：把 `TEST_DATABASE_URL` 改指向本进程的库。用例里照旧
 * `openDatabase("TEST_DATABASE_URL")`，不必知道自己被隔离了。库在本轮结束时由
 * `global-setup.ts` 统一收回，与用例自己的 `afterAll` 关池顺序无关。
 */

import { Client } from "pg";
import { TEST_DATABASE_PREFIX } from "./global-setup";

const baseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 同一个 worker 里文件名会变，库名只跟进程走。 */
const databaseName = `${TEST_DATABASE_PREFIX}${process.pid}`;

if (baseUrl) {
  const url = new URL(baseUrl);
  const current = url.pathname.replace(/^\//, "");
  if (current !== databaseName) {
    url.pathname = `/${databaseName}`;
    await ensureDatabase(baseUrl, databaseName);
    process.env.TEST_DATABASE_URL = url.toString();
  }
}

async function ensureDatabase(connectionString: string, name: string): Promise<void> {
  const admin = new Client({ connectionString, application_name: "ai-trpg-test-database" });
  await admin.connect();
  try {
    await admin.query(`create database "${name}"`);
  } catch (error) {
    // 同一个 worker 的后续文件不必再建；这里只容忍「已经有了」。
    if ((error as { code?: string }).code !== "42P04") {
      throw error;
    }
  } finally {
    await admin.end();
  }
}
