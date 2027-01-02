/** 开发期 `status-effect-add` HTTP 入口：鉴权、落状态效果与公共事件。 */

import { DEFAULT_SERVER_PORT, DEFAULT_WEB_PORT, webBaseUrl } from "@ai-trpg/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { buildApp } from "../src/app";
import type { DatabaseHandle } from "../src/db/connect";
import { openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { games } from "../src/db/schema";
import type { Env } from "../src/env";
import { getGameState } from "../src/game/game-state";
import { ADMIN_USER, DEVELOPER_USER } from "../src/identity";
import { DeterministicEmbeddingProvider } from "../src/rag/embeddings";
import { loginAs } from "./auth";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const SLUG = `status-effect-add-${Date.now()}`;

const testEnv: Env = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: DEFAULT_SERVER_PORT,
  CORS_ORIGINS: webBaseUrl(DEFAULT_WEB_PORT),
  LOG_LEVEL: "silent",
  DEEPSEEK_MAX_CONCURRENCY: 4,
};

describe.skipIf(!testDatabaseUrl)("开发期 status-effect-add 路由", () => {
  let handle: DatabaseHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: { authorization: string };
  let adminAuth: { authorization: string };

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
    app = await buildApp(testEnv, () => handle.db, {
      logger: false,
      knowledgeProvider: new DeterministicEmbeddingProvider(),
    });
    auth = { authorization: (await loginAs(app, DEVELOPER_USER.username)).authorization };
    adminAuth = { authorization: (await loginAs(app, ADMIN_USER.username)).authorization };
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:crow-grave", slug: SLUG },
    });
    expect(created.statusCode).toBe(200);
  });

  afterAll(async () => {
    if (handle) {
      await handle.db.delete(games).where(eq(games.slug, SLUG));
      await handle.pool.end();
    }
    if (app) {
      await app.close();
    }
  });

  const post = (payload: Record<string, unknown>, headers: Record<string, string> = auth) =>
    app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/${encodeURIComponent("拾骨人伊莱")}/status-effects`,
      headers,
      payload,
    });

  it("直接挂上状态效果，同 key 覆盖定义并写 status_effect_change 公共事件", async () => {
    const first = await post({
      key: "ash",
      name: "余烬",
      content: "肩头落着一点将熄的暗红余烬。",
      duration: 2,
      mode: "agent",
      appearance: "肩头落着暗红余烬。",
      stats: { strength: 1 },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      result: {
        actorName: "拾骨人伊莱",
        statusEffect: {
          key: "ash",
          name: "余烬",
          duration: 2,
          mode: "agent",
          appearance: "肩头落着暗红余烬。",
          stats: { strength: 1 },
        },
      },
    });

    const state = await getGameState(handle.db, SLUG);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "拾骨人伊莱");
    expect(actor?.statusEffects.map((effect) => effect.key)).toContain("ash");
    expect(state.messages.at(-1)).toMatchObject({ kind: "status_effect_change" });

    const second = await post({
      key: "ash",
      name: "余烬",
      content: "换了一段规则文本。",
      duration: 5,
    });
    expect(second.statusCode).toBe(200);
    const after = await getGameState(handle.db, SLUG);
    const updated = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "拾骨人伊莱");
    const overridden = updated?.statusEffects.filter((effect) => effect.key === "ash") ?? [];
    expect(overridden).toHaveLength(1);
    expect(overridden[0]).toMatchObject({ duration: 5, content: "换了一段规则文本。" });
  });

  it("白名单外的属性调整被拒，未知角色 404，非局主 403", async () => {
    const invalid = await post({
      key: "bad",
      name: "越界",
      content: "不该生效。",
      stats: { wisdom: 1 },
    });
    expect(invalid.statusCode).toBe(409);
    expect(invalid.json()).toMatchObject({ error: "invalid_state" });

    const missing = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/${encodeURIComponent("不存在的人")}/status-effects`,
      headers: auth,
      payload: { key: "ash", name: "余烬", content: "灰。" },
    });
    expect(missing.statusCode).toBe(404);

    const forbidden = await post({ key: "ash", name: "余烬", content: "灰。" }, adminAuth);
    expect(forbidden.statusCode).toBe(403);
  });
});
