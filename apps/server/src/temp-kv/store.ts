/** UNLOGGED 表上的临时 KV：键值、TTL 与机会清扫；命名空间由调用方用 key 前缀表达。 */

import { and, desc, eq, inArray, like, lte } from "drizzle-orm";
import type { Database } from "../db/pool";
import { tempKvEntries } from "../db/schema";
import { toJsonValue } from "../jobs/json";

/** 事务执行器：调用方决定传 `db` 还是 `tx`。 */
export type TempKvExecutor = Pick<Database, "select" | "insert" | "update" | "delete">;

export type TempKvEntry<T> = {
  key: string;
  value: T;
  expiresAt: Date;
  updatedAt: Date;
};

export type TempKvOptions = {
  now?: Date;
};

export type ReadTempKvOptions = TempKvOptions & {
  /** 在事务里锁住这一行，做读改写时用。 */
  forUpdate?: boolean;
};

function ttlMsOf(ttlMs: number): number {
  if (!Number.isInteger(ttlMs) || ttlMs <= 0) {
    throw new RangeError("ttlMs 必须是正整数");
  }
  return ttlMs;
}

/** 读一条；已过期按不存在处理，并顺手删掉。 */
export async function readTempKv<T>(
  db: TempKvExecutor,
  key: string,
  options: ReadTempKvOptions = {},
): Promise<TempKvEntry<T> | null> {
  const now = options.now ?? new Date();
  const query = db.select().from(tempKvEntries).where(eq(tempKvEntries.key, key)).limit(1);
  const rows = options.forUpdate === true ? await query.for("update") : await query;
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  if (row.expiresAt.getTime() <= now.getTime()) {
    await db
      .delete(tempKvEntries)
      .where(and(eq(tempKvEntries.key, key), lte(tempKvEntries.expiresAt, now)));
    return null;
  }
  return {
    key: row.key,
    value: row.value as T,
    expiresAt: row.expiresAt,
    updatedAt: row.updatedAt,
  };
}

/** 写入或覆盖一条，`expiresAt` 从现在起算 `ttlMs`。 */
export async function writeTempKv<T>(
  db: TempKvExecutor,
  key: string,
  value: T,
  ttlMs: number,
  options: TempKvOptions = {},
): Promise<void> {
  const now = options.now ?? new Date();
  const expiresAt = new Date(now.getTime() + ttlMsOf(ttlMs));
  const payload = toJsonValue(value, `temp-kv ${key}`);
  await db
    .insert(tempKvEntries)
    .values({ key, value: payload, expiresAt, updatedAt: now })
    .onConflictDoUpdate({
      target: tempKvEntries.key,
      set: { value: payload, expiresAt, updatedAt: now },
    });
}

/** 删除一条；返回是否删到了行。 */
export async function deleteTempKv(db: TempKvExecutor, key: string): Promise<boolean> {
  const deleted = await db
    .delete(tempKvEntries)
    .where(eq(tempKvEntries.key, key))
    .returning({ key: tempKvEntries.key });
  return deleted.length > 0;
}

/** 清掉所有已过期条目；返回删除条数。 */
export async function sweepExpiredTempKv(
  db: TempKvExecutor,
  options: TempKvOptions = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const deleted = await db
    .delete(tempKvEntries)
    .where(lte(tempKvEntries.expiresAt, now))
    .returning({ key: tempKvEntries.key });
  return deleted.length;
}

/** 按前缀保留最近的 `keep` 条，其余删除；返回删除条数。 */
export async function trimTempKvPrefix(
  db: TempKvExecutor,
  prefix: string,
  keep: number,
): Promise<number> {
  if (!Number.isInteger(keep) || keep < 0) {
    throw new RangeError("keep 必须是非负整数");
  }
  const escaped = prefix.replace(/[\\%_]/g, "\\$&");
  const stale = await db
    .select({ key: tempKvEntries.key })
    .from(tempKvEntries)
    .where(like(tempKvEntries.key, `${escaped}%`))
    .orderBy(desc(tempKvEntries.updatedAt))
    .offset(keep);
  if (stale.length === 0) {
    return 0;
  }
  const deleted = await db
    .delete(tempKvEntries)
    .where(
      inArray(
        tempKvEntries.key,
        stale.map((row) => row.key),
      ),
    )
    .returning({ key: tempKvEntries.key });
  return deleted.length;
}
