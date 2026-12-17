/** 开发期登录、登出与会话令牌。 */

import { DEFAULT_DEV_PASSWORD, DEFAULT_SERVER_PORT } from "@ai-trpg/shared";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { buildApp } from "../src/app";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { ephemeralEntries } from "../src/db/schema";
import type { Env } from "../src/env";
import { ADMIN_USER, DEVELOPER_USER, PLAYER_USER } from "../src/identity";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const testEnv: Env = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: DEFAULT_SERVER_PORT,
  CORS_ORIGINS: "*",
  LOG_LEVEL: "silent",
  DEEPSEEK_MAX_CONCURRENCY: 4,
};

describe.skipIf(!testDatabaseUrl)("开发期账号", () => {
  let handle: DatabaseHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
    app = await buildApp(testEnv, () => handle.db, { logger: false });
  });

  afterAll(async () => {
    if (handle) {
      await handle.pool.end();
    }
    if (app) {
      await app.close();
    }
  });

  const login = (username: string, password = DEFAULT_DEV_PASSWORD) =>
    app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password },
    });

  it("三个种子用户都能登录，身份与运维标记正确", async () => {
    for (const [user, isAdmin] of [
      [DEVELOPER_USER, false],
      [PLAYER_USER, false],
      [ADMIN_USER, true],
    ] as const) {
      const response = await login(user.username);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        token: expect.any(String),
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          isAdmin,
        },
      });
    }
  });

  it("密码错、未知用户与旧 demo 用户名都返回 401", async () => {
    expect((await login(DEVELOPER_USER.username, "wrong")).statusCode).toBe(401);
    expect((await login("nobody")).statusCode).toBe(401);
    expect((await login("demo")).statusCode).toBe(401);
  });

  it("会话令牌解析身份，登出即撤销且可重复登出", async () => {
    const loggedIn = await login(PLAYER_USER.username);
    const token = (loggedIn.json() as { token: string }).token;
    const auth = { authorization: `Bearer ${token}` };

    const rows = await handle.db
      .select()
      .from(ephemeralEntries)
      .where(like(ephemeralEntries.key, `session:${token}`));
    expect(rows).toHaveLength(1);

    const me = await app.inject({ method: "GET", url: "/api/v1/me", headers: auth });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      user: { username: PLAYER_USER.username, isAdmin: false },
    });

    const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: auth });
    expect(logout.statusCode).toBe(200);
    expect(logout.json()).toEqual({ ok: true });

    const after = await app.inject({ method: "GET", url: "/api/v1/me", headers: auth });
    expect(after.statusCode).toBe(401);
    expect(
      await handle.db
        .select()
        .from(ephemeralEntries)
        .where(eq(ephemeralEntries.key, `session:${token}`)),
    ).toHaveLength(0);

    const repeat = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: auth });
    expect(repeat.statusCode).toBe(200);
  });
});
