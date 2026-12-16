import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  deleteEphemeral,
  readEphemeral,
  sweepExpiredEphemeral,
  trimEphemeralPrefix,
  writeEphemeral,
} from "../src/ephemeral/store";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("临时 KV（UNLOGGED）", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDemoData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("ephemeral_entries 在 PostgreSQL 里真的是 UNLOGGED", async () => {
    const result = await handle.db.execute(
      sql`select relpersistence from pg_class where relname = 'ephemeral_entries'`,
    );
    const rows = result.rows as { relpersistence: string }[];
    expect(rows[0]?.relpersistence).toBe("u");
  });

  it("读写、TTL 过期与删除", async () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    await writeEphemeral(handle.db, "test:a", { n: 1 }, 1000, { now });
    expect((await readEphemeral<{ n: number }>(handle.db, "test:a", { now }))?.value).toEqual({
      n: 1,
    });

    expect(await readEphemeral(handle.db, "test:a", { now: new Date(now.getTime() + 1000) })).toBe(
      null,
    );
    expect(await deleteEphemeral(handle.db, "test:a")).toBe(false);
  });

  it("清扫过期条目并按前缀修剪", async () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    await writeEphemeral(handle.db, "trim:old", 1, 1000, { now });
    await writeEphemeral(handle.db, "trim:mid", 2, 60_000, { now: new Date(now.getTime() + 10) });
    await writeEphemeral(handle.db, "trim:new", 3, 60_000, { now: new Date(now.getTime() + 20) });
    expect(await trimEphemeralPrefix(handle.db, "trim:", 2)).toBe(1);
    const checkAt = new Date(now.getTime() + 100);
    expect(await readEphemeral(handle.db, "trim:old", { now: checkAt })).toBeNull();
    expect(await readEphemeral(handle.db, "trim:mid", { now: checkAt })).not.toBeNull();

    await writeEphemeral(handle.db, "sweep:expired", 1, 1000, { now });
    const swept = await sweepExpiredEphemeral(handle.db, {
      now: new Date(now.getTime() + 2000),
    });
    expect(swept).toBeGreaterThanOrEqual(1);
    expect(await readEphemeral(handle.db, "sweep:expired")).toBeNull();
  });
});
