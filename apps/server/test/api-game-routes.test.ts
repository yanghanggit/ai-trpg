/**
 * 业务 API 的骨架守卫：身份、建局、接管、提交动作与事件流。
 *
 * 只覆盖传输层：参数形状、错误码与「动作真的落了事件」。玩法结果由 `game` 的用例负责。
 * 需要 TEST_DATABASE_URL；未配置时整组跳过。
 */

import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SERVER_PORT } from "@ai-trpg/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getContentPack } from "../seeds";
import "../src/db/env";
import { buildApp } from "../src/app";
import type { DatabaseHandle } from "../src/db/connect";
import { openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors, games, users } from "../src/db/schema";
import type { Env } from "../src/env";
import { getGameState } from "../src/game/game-state";
import { CORPSE_JOB, CORPSE_QUEUE } from "../src/game-ops/corpse-jobs";
import { COMPACT_JOB, PROBE_JOB } from "../src/game-ops/inspect-jobs";
import { createJobRegistry } from "../src/game-ops/jobs";
import { TURN_QUEUE } from "../src/game-ops/turn-jobs";
import { ADMIN_USER, DEVELOPER_USER } from "../src/identity";
import { JobStore } from "../src/jobs/store";
import { JobWorker } from "../src/jobs/worker";
import type { ChatCompletionService } from "../src/llm/protocol";
import type { ChatCompletionResult } from "../src/llm/types";
import { DeterministicEmbeddingProvider } from "../src/rag/embeddings";
import { knowledgeFacts } from "../src/rag/facts";
import { personalCollection, worldCollection } from "../src/rag/knowledge";
import { countCollection } from "../src/rag/store";
import { loginAs } from "./auth";
import { actorItemSeq } from "./item-seq";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const SLUG = `api-test-${Date.now()}`;

const testEnv: Env = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: DEFAULT_SERVER_PORT,
  CORS_ORIGINS: "*",
  LOG_LEVEL: "silent",
  DEEPSEEK_MAX_CONCURRENCY: 4,
};

/** wait 不需要模型：被调用就说明链路漏跑了推理。 */
const unusedService: ChatCompletionService = {
  async complete(): Promise<ChatCompletionResult> {
    throw new Error("这条用例不该调用模型");
  },
};

describe.skipIf(!testDatabaseUrl)("业务 API", () => {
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
  });

  afterAll(async () => {
    if (handle) {
      for (const slug of [
        SLUG,
        `${SLUG}-list`,
        `${SLUG}-prompt`,
        `${SLUG}-snapshot`,
        `${SLUG}-snapshot-fork`,
        `${SLUG}-close`,
        `${SLUG}-abandon`,
        `${SLUG}-world`,
        `${SLUG}-operator`,
        `${SLUG}-right`,
        `${SLUG}-hint`,
        `${SLUG}-deaths`,
        `${SLUG}-inline`,
      ]) {
        await handle.db.delete(games).where(eq(games.slug, slug));
      }
      await handle.pool.end();
    }
    if (app) {
      await app.close();
    }
  });

  it("缺少令牌返回 401", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/me" });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: "unauthorized" });
  });

  it("无效令牌返回 401", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { authorization: "Bearer nobody" },
    });
    expect(response.statusCode).toBe(401);
  });

  it("令牌解析出身份", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/me", headers: auth });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      user: { username: DEVELOPER_USER.username, isAdmin: false },
    });
  });

  it("建局、读状态、接管、提交动作、读事件流", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:crow-grave", slug: SLUG },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({
      view: { game: { slug: SLUG, version: 0 }, viewer: { name: "拾骨人伊莱" } },
    });
    const pack = getContentPack("dark-fantasy:crow-grave");
    expect(
      await countCollection(handle.db, worldCollection(pack.world.key, pack.world.contentVersion)),
    ).toBe(knowledgeFacts(pack.knowledge).length);

    // 客户端入口：观看者投影。
    const view = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}`,
      headers: auth,
    });
    expect(view.statusCode).toBe(200);
    expect(view.json()).toMatchObject({
      view: {
        game: { slug: SLUG },
        viewer: { name: "拾骨人伊莱", concealed: false },
        stage: { name: "鸦葬岗", actors: expect.any(Array), zones: expect.any(Array) },
        knownWorld: { places: expect.any(Array), passages: expect.any(Array) },
      },
    });

    // 换一个观看者：投影跟着换人，不是同一份上帝视角。
    const otherView = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}?actor=${encodeURIComponent("收尸人卡尔")}`,
      headers: auth,
    });
    expect(otherView.statusCode).toBe(200);
    expect(otherView.json()).toMatchObject({ view: { viewer: { name: "收尸人卡尔" } } });

    // 感知日志：单独一个读入口，页面暂不展示。
    const log = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/log`,
      headers: auth,
    });
    expect(log.statusCode).toBe(200);
    expect(log.json()).toMatchObject({
      log: { owner: { name: "拾骨人伊莱" }, entries: expect.any(Array) },
    });

    // 控制面投影：上帝视角的活状态。
    const state = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/state`,
      headers: auth,
    });
    expect(state.statusCode).toBe(200);
    expect(state.json()).toMatchObject({ state: { game: { slug: SLUG, version: 0 } } });

    const stageMap = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/stage-map`,
      headers: auth,
    });
    // 舞台在测试世界里不止一个，所以按名字挑着看：两边都带 id，编排靠 id 定位。
    expect(stageMap.json().stages).toEqual(
      expect.arrayContaining([
        {
          id: expect.any(String),
          name: "鸦葬岗",
          stageSeq: expect.any(Number),
          actors: expect.arrayContaining([
            {
              id: expect.any(String),
              name: expect.any(String),
              signatureSeq: expect.any(Number),
              concealed: expect.any(Boolean),
            },
          ]),
        },
      ]),
    );

    const control = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/control`,
      headers: auth,
      payload: {},
    });
    expect(control.statusCode).toBe(200);
    expect(control.json()).toMatchObject({ result: { actorId: expect.any(String) } });

    // wait 不调模型：这条用例只验证「HTTP → 作业 → 服务层 → 事件流」这条链路。
    const queued = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/actions`,
      headers: auth,
      payload: { actions: [{ kind: "wait" }] },
    });
    expect(queued.statusCode).toBe(202);
    expect(queued.json()).toMatchObject({
      job: { status: "pending", kind: "turn.actor.player", result: null },
    });
    const jobId = (queued.json() as { job: { jobId: string } }).job.jobId;

    // 测试里没有常驻 worker：用真实注册表 + 假服务把队列跑一批。
    const worker = new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service: unusedService, inferenceService: unusedService }),
      }),
      { queues: [TURN_QUEUE, CORPSE_QUEUE] },
    );
    expect(await worker.runOnce()).toBe(1);

    const finished = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/jobs/${jobId}`,
      headers: auth,
    });
    expect(finished.statusCode).toBe(200);
    expect(finished.json()).toMatchObject({
      job: { status: "succeeded", result: { ok: true, actions: ["wait"] } },
    });

    const messages = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/messages`,
      headers: auth,
    });
    expect(messages.statusCode).toBe(200);
    expect(messages.json()).toMatchObject({ messageCursor: expect.any(Number) });
    const rows = (messages.json() as { messages: Record<string, unknown>[] }).messages;
    expect(rows.length).toBeGreaterThan(0);

    const last = rows.at(-1);
    const one = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/messages/${last?.sequence}`,
      headers: auth,
    });
    expect(one.statusCode).toBe(200);
    expect(one.json()).toEqual({ message: last, audience: "stage" });

    const absent = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/messages/9999`,
      headers: auth,
    });
    expect(absent.statusCode).toBe(404);
  });

  it("内联内容包随建局同步世界与个人知识，并拒绝缺 knowledge 的 personalKnowledge", async () => {
    const slug = `${SLUG}-inline`;
    const pack = getContentPack("dark-fantasy:broken-bridge-inn");
    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: {
        world: pack.world,
        personalKnowledge: pack.personalKnowledge,
        slug: `${slug}-bad`,
      },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: "invalid_request" });

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: {
        world: pack.world,
        knowledge: pack.knowledge,
        personalKnowledge: pack.personalKnowledge,
        slug,
      },
    });
    expect(created.statusCode).toBe(200);
    expect(
      await countCollection(handle.db, worldCollection(pack.world.key, pack.world.contentVersion)),
    ).toBe(knowledgeFacts(pack.knowledge).length);
    for (const [actorKey, knowledge] of Object.entries(pack.personalKnowledge ?? {})) {
      expect(
        await countCollection(
          handle.db,
          personalCollection(pack.world.key, pack.world.contentVersion, actorKey),
        ),
      ).toBe(knowledgeFacts(knowledge).length);
    }
  });

  it("建局即把默认可控角色的回合交给玩家端：不调调试接管也能交动作", async () => {
    // 玩家端没有「接管」这个动作；绑定是建局的事实。
    const slug = `${SLUG}-control`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:broken-bridge-inn", slug },
    });
    expect(created.statusCode).toBe(200);

    const queued = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/actors/无名旅人/actions`,
      headers: auth,
      payload: { actions: [{ kind: "wait" }] },
    });
    expect(queued.statusCode).toBe(202);
    const jobId = (queued.json() as { job: { jobId: string } }).job.jobId;

    const worker = new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service: unusedService, inferenceService: unusedService }),
      }),
      { queues: [TURN_QUEUE, CORPSE_QUEUE] },
    );
    expect(await worker.runOnce()).toBe(1);

    // 结算这一关才校验控制权：没绑定会在这里报「actor 没有玩家端绑定」。
    const finished = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}/jobs/${jobId}`,
      headers: auth,
    });
    expect(finished.json()).toMatchObject({
      job: { status: "succeeded", result: { ok: true, actions: ["wait"] } },
    });
  });

  it("认知走独立 POST：直接返回，不建作业、不推时钟", async () => {
    const slug = `${SLUG}-cognition`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:broken-bridge-inn", slug },
    });
    expect(created.statusCode).toBe(200);

    const empty = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/actors/无名旅人/actions`,
      headers: auth,
      payload: {},
    });
    expect(empty.statusCode).toBe(400);

    const before = await getGameState(handle.db, slug);
    const named = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/actors/无名旅人/identities`,
      headers: auth,
      payload: { identities: [{ target: "温娜", name: "老板娘" }] },
    });
    expect(named.statusCode).toBe(200);
    expect(named.json()).toMatchObject({
      identities: [
        {
          targetSignatureSeq: expect.any(Number),
          name: "老板娘",
          text: expect.any(String),
        },
      ],
      version: before.game.version + 1,
    });

    const recalled = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/actors/无名旅人/routes`,
      headers: auth,
      payload: { routes: [{ to: "灶房" }] },
    });
    expect(recalled.statusCode).toBe(200);
    expect(recalled.json()).toMatchObject({
      routes: [{ ok: true, text: expect.any(String), toStageId: expect.any(String) }],
    });

    // 寻路失败也是认知结论：200 + ok:false。
    const failed = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/actors/无名旅人/routes`,
      headers: auth,
      payload: { routes: [{ to: "根本没有这个地方" }] },
    });
    expect(failed.statusCode).toBe(200);
    expect(failed.json()).toMatchObject({
      routes: [{ ok: false, text: expect.stringContaining("无法寻路") }],
    });

    const after = await getGameState(handle.db, slug);
    expect(after.game.turnClock).toBe(before.game.turnClock);
    expect(after.messages.length).toBe(before.messages.length);
    const jobs = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}/jobs?status=all`,
      headers: auth,
    });
    expect((jobs.json() as { jobs: unknown[] }).jobs).toEqual([]);
  });

  it("运维不能以角色身份写入：接管与玩家动作都只属于局主", async () => {
    const slug = `${SLUG}-operator`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:broken-bridge-inn", slug },
    });
    expect(created.statusCode).toBe(200);

    // 以角色身份写入只留给局主：运维接管会把控制绑定记到玩家名下。
    const requests = [
      { method: "POST" as const, url: `/api/v1/games/${slug}/actors/温娜/control`, payload: {} },
      { method: "DELETE" as const, url: `/api/v1/games/${slug}/actors/温娜/control` },
      {
        method: "POST" as const,
        url: `/api/v1/games/${slug}/actors/无名旅人/actions`,
        payload: { actions: [{ kind: "wait" }] },
      },
      {
        method: "POST" as const,
        url: `/api/v1/games/${slug}/actors/无名旅人/identities`,
        payload: { identities: [{ target: "温娜", name: "老板娘" }] },
      },
      {
        method: "POST" as const,
        url: `/api/v1/games/${slug}/actors/无名旅人/routes`,
        payload: { routes: [{ to: "灶房" }] },
      },
    ];
    for (const request of requests) {
      const response = await app.inject({ ...request, headers: adminAuth });
      expect(response.statusCode).toBe(403);
    }
  });

  it("运维只读：四个推进口一律拒运维，开发身份照旧能推", async () => {
    const slug = `${SLUG}-right`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:broken-bridge-inn", slug },
    });
    expect(created.statusCode).toBe(200);
    const opened = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/rounds`,
      headers: auth,
    });
    expect(opened.statusCode).toBe(200);
    const order = (opened.json() as { round: { slots: { actorName: string }[] } }).round;
    const firstActor = order.slots[0]?.actorName ?? "温娜";

    const turnRequests = [
      {
        url: `/api/v1/games/${slug}/actors/温娜/turns`,
        payload: {},
      },
      {
        url: `/api/v1/games/${slug}/turns/empty`,
        payload: { actors: [firstActor] },
      },
      {
        url: `/api/v1/games/${slug}/turns/stage`,
        payload: { stage: "灶房" },
      },
      {
        url: `/api/v1/games/${slug}/turns/world`,
        payload: {},
      },
    ];
    for (const request of turnRequests) {
      const response = await app.inject({
        method: "POST",
        url: request.url,
        headers: adminAuth,
        payload: request.payload,
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: "forbidden" });
    }

    // 开发期身份不是运维：同一个口子照旧能入队。
    const emptyByDeveloper = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/turns/empty`,
      headers: auth,
      payload: { actors: [firstActor] },
    });
    expect(emptyByDeveloper.statusCode).toBe(202);
  });

  it("agent 回合的临时指示随请求进入作业 payload", async () => {
    const slug = `${SLUG}-hint`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:crow-grave", slug },
    });
    expect(created.statusCode).toBe(200);

    const url = `/api/v1/games/${slug}/actors/${encodeURIComponent("收尸人卡尔")}/turns`;
    const invalid = await app.inject({
      method: "POST",
      url,
      headers: auth,
      payload: { hint: "   " },
    });
    expect(invalid.statusCode).toBe(400);

    const hint = "本回合只看现场，不移动。";
    const response = await app.inject({
      method: "POST",
      url,
      headers: auth,
      payload: { hint },
    });
    expect(response.statusCode).toBe(202);
    const jobId = (response.json() as { job: { jobId: string } }).job.jobId;
    const record = await new JobStore(handle.db).getRecord(jobId);
    expect(record?.payload).toMatchObject({ actorName: "收尸人卡尔", hint });
    // 只验证入队形状，不跑模型：当场撤掉排队中的作业，别占着车道。
    await new JobStore(handle.db).requestCancel(jobId);
  });

  it("world 占位回合可由编排入队：只收轮，不改生命周期", async () => {
    const slug = `${SLUG}-world`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:crow-grave", slug },
    });
    expect(created.statusCode).toBe(200);

    const opened = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/rounds`,
      headers: auth,
    });
    const order = (opened.json() as { round: { slots: { actorName: string }[] } }).round;
    const names = order.slots.map((entry) => entry.actorName);
    const emptyResponse = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/turns/empty`,
      headers: auth,
      payload: { actors: names },
    });
    expect(emptyResponse.statusCode).toBe(202);

    const worker = new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service: unusedService, inferenceService: unusedService }),
      }),
      { queues: [TURN_QUEUE, CORPSE_QUEUE] },
    );
    // 空回合占舞台车道：跑完之前世界收轮会被挡住。
    let pending = (emptyResponse.json() as { jobs: unknown[] }).jobs.length;
    while (pending > 0) {
      const ran = await worker.runOnce();
      expect(ran).toBeGreaterThan(0);
      pending -= ran;
    }

    const queued = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/turns/world`,
      headers: auth,
      payload: {},
    });
    expect(queued.statusCode).toBe(202);
    const jobId = (queued.json() as { job: { jobId: string } }).job.jobId;
    expect(await worker.runOnce()).toBe(1);

    const finished = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}/jobs/${jobId}`,
      headers: auth,
    });
    expect(finished.json()).toMatchObject({
      job: { kind: "turn.world", status: "succeeded", result: { ok: true } },
    });

    // world 落账 = 这一轮收轮：current 不再有进行中的那一个，而按 id 读它已收轮。
    const current = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}/rounds/current`,
      headers: auth,
    });
    expect(current.json()).toMatchObject({ round: null });

    const state = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}/state`,
      headers: auth,
    });
    expect(state.json()).toMatchObject({ state: { game: { status: "active" } } });
  });

  it("动作参数组合错误在服务端也被拦下", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/actions`,
      headers: auth,
      payload: {
        actions: [
          {
            kind: "use",
            item: await actorItemSeq(handle.db, SLUG, "拾骨人伊莱", "拾骨钩"),
          },
        ],
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "invalid_request" });
  });

  it("换装作为普通回合动作入队（与 NPC 同形）", async () => {
    const hookSeq = await actorItemSeq(handle.db, SLUG, "拾骨人伊莱", "拾骨钩");
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/actions`,
      headers: auth,
      payload: {
        actions: [{ kind: "equip", item: hookSeq }],
      },
    });
    expect(response.statusCode).toBe(202);
    const jobId = (response.json() as { job: { jobId: string } }).job.jobId;
    expect(response.json()).toMatchObject({ job: { kind: "turn.actor.player" } });
    // 收尾：撤掉这条只验形状的作业，别占住舞台车道。
    await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/jobs/${jobId}/cancel`,
      headers: adminAuth,
    });
  });

  it("换装草稿：新建、编辑返回预览，放弃即清，确认才成为回合", async () => {
    const apronSeq = await actorItemSeq(handle.db, SLUG, "拾骨人伊莱", "骨粉围裙");
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/wear-drafts`,
      headers: auth,
      payload: { action: { kind: "unequip", item: apronSeq } },
    });
    expect(created.statusCode).toBe(200);
    const draft = created.json() as { draftId: string; preview: { changed: boolean } };
    expect(draft.preview.changed).toBe(true);

    const edited = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/wear-drafts/${draft.draftId}/edits`,
      headers: auth,
      payload: { action: { kind: "equip", item: apronSeq } },
    });
    expect(edited.statusCode).toBe(200);
    expect((edited.json() as { preview: { changed: boolean } }).preview.changed).toBe(false);

    const confirmed = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/wear-drafts/${draft.draftId}/confirm`,
      headers: auth,
      payload: { actions: [{ kind: "wait" }] },
    });
    // 草稿没有净变化：带一条动作仍是一份普通回合，照常入队。
    expect(confirmed.statusCode).toBe(202);
    const confirmedJob = (confirmed.json() as { job: { jobId: string } }).job.jobId;
    await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/jobs/${confirmedJob}/cancel`,
      headers: adminAuth,
    });

    const expired = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/wear-drafts/${draft.draftId}/edits`,
      headers: auth,
      payload: { action: { kind: "equip", item: apronSeq } },
    });
    expect(expired.statusCode).toBe(404);
  });

  it("建局数据只取建局物化的行，不含运行时集合", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/build`,
      headers: auth,
    });
    expect(response.statusCode).toBe(200);

    const body = response.json() as {
      game: { slug: string };
      world: { name: string };
      stages: unknown[];
      actors: unknown[];
      actorItems: unknown[];
      droppedItems: unknown[];
      stageItems: unknown[];
    };
    expect(body.game.slug).toBe(SLUG);
    expect(body.world.name.length).toBeGreaterThan(0);
    expect(body.stages.length).toBeGreaterThan(0);
    expect(body.actors.length).toBeGreaterThan(0);
    expect(
      body.actorItems.length + body.droppedItems.length + body.stageItems.length,
    ).toBeGreaterThan(0);
    // 运行时状态不在这里：它每天都在长，不该混进这份可以通读的原文。
    expect(body).not.toHaveProperty("messages");
    expect(body).not.toHaveProperty("memories");
    expect(body).not.toHaveProperty("jobs");
  });

  it("图谱是同一份活状态的索引：舞台、actor 与顺位，不含事件流", async () => {
    const first = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/graph`,
      headers: auth,
    });
    expect(first.statusCode).toBe(200);

    const before = first.json() as {
      game: { slug: string };
      world: { name: string };
      stages: { id: string; zones: unknown[] }[];
      passages: {
        id: string;
        fromStageId: string;
        toStageId: string;
        fromGateKey: string;
        toGateKey: string;
        forward: string;
        backward: string;
      }[];
      connections: { fromStageId: string; toStageId: string; passage: string }[];
      actors: { id: string; stageId: string; hp: number; maxHp: number }[];
      round: unknown;
      messages?: unknown;
      visits?: unknown;
      player?: unknown;
    };
    expect(before.game.slug).toBe(SLUG);
    expect(before.world.name.length).toBeGreaterThan(0);
    expect(before.stages.length).toBeGreaterThan(0);
    expect(before.actors.length).toBeGreaterThan(0);

    // 舞台与 actor 靠 stageId 相连；边是有向的，两端都得是已知舞台。
    const stageIds = new Set(before.stages.map((stage) => stage.id));
    expect(before.actors.every((actor) => stageIds.has(actor.stageId))).toBe(true);
    expect(
      before.connections.every(
        (edge) => stageIds.has(edge.fromStageId) && stageIds.has(edge.toStageId),
      ),
    ).toBe(true);
    // 通道是源数据：两端舞台与两端通路都必须指向已知实体。
    expect(before.passages.length).toBeGreaterThan(0);
    expect(
      before.passages.every(
        (passage) =>
          stageIds.has(passage.fromStageId) &&
          stageIds.has(passage.toStageId) &&
          passage.fromGateKey.length > 0 &&
          passage.toGateKey.length > 0,
      ),
    ).toBe(true);
    expect(before.actors.every((actor) => actor.hp <= actor.maxHp)).toBe(true);

    // 没有进行中的行动轮就是 null，不是空对象或空数组。
    expect(before.round).toBeNull();
    // 无界的运行时集合不进来：事件流随长局增长，player 与世界级提示词不是图谱要的。
    expect(before).not.toHaveProperty("messages");
    expect(before).not.toHaveProperty("visits");
    expect(before).not.toHaveProperty("player");

    const opened = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/rounds`,
      headers: auth,
    });
    expect(opened.statusCode).toBe(200);
    const roundId = (opened.json() as { round: { id: string } }).round.id;

    const withRound = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/graph`,
      headers: auth,
    });
    expect(withRound.statusCode).toBe(200);
    expect(withRound.json()).toMatchObject({
      round: {
        id: roundId,
        status: "active",
        layout: "line",
        nextActors: expect.arrayContaining([
          expect.objectContaining({ actorName: expect.any(String), alive: expect.any(Boolean) }),
        ]),
        slots: expect.arrayContaining([expect.objectContaining({ actorId: expect.any(String) })]),
      },
    });

    await app.inject({
      method: "DELETE",
      url: `/api/v1/games/${SLUG}/rounds/${roundId}`,
      headers: auth,
    });
  });

  it("探针按 owner 门牌取目标：缺 name / 未知 owner 直接 400", async () => {
    const missing = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/probe`,
      headers: auth,
      payload: { owner: "actor", message: "你在哪？" },
    });
    expect(missing.statusCode).toBe(400);

    const unknownOwner = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/probe`,
      headers: auth,
      payload: { owner: "nobody", message: "你在哪？" },
    });
    expect(unknownOwner.statusCode).toBe(400);
  });

  it("探针与压缩都入队：请求里不跑模型", async () => {
    const probe = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/probe`,
      headers: auth,
      payload: { owner: "world", message: "你在哪？" },
    });
    expect(probe.statusCode).toBe(202);
    const probeJob = probe.json() as { job: { jobId: string; kind: string; status: string } };
    expect(probeJob.job).toMatchObject({ kind: PROBE_JOB, status: "pending" });

    const compact = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/compact`,
      headers: auth,
      payload: { owner: "world" },
    });
    expect(compact.statusCode).toBe(202);
    const compactJob = compact.json() as { job: { jobId: string; kind: string; status: string } };
    expect(compactJob.job).toMatchObject({ kind: COMPACT_JOB, status: "pending" });

    // 收尾：撤掉两条只验入队的作业，别挡住后面的快照。
    for (const jobId of [probeJob.job.jobId, compactJob.job.jobId]) {
      const canceled = await app.inject({
        method: "POST",
        url: `/api/v1/games/${SLUG}/jobs/${jobId}/cancel`,
        headers: adminAuth,
      });
      expect(canceled.statusCode).toBe(200);
    }
  });

  it("快照写盘后可列出、可按份读原文，越界份名读不到", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-trpg-snap-api-"));
    const previous = process.env.SNAPSHOTS_DIR;
    process.env.SNAPSHOTS_DIR = root;
    try {
      const snapshotSlug = `${SLUG}-snapshot`;
      const forkSlug = `${snapshotSlug}-fork`;
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/games",
        headers: auth,
        payload: { seed: "dark-fantasy:crow-grave", slug: snapshotSlug },
      });
      expect(created.statusCode).toBe(200);

      const blocker = await app.inject({
        method: "POST",
        url: `/api/v1/games/${snapshotSlug}/probe`,
        headers: auth,
        payload: { owner: "world", message: "在吗？" },
      });
      expect(blocker.statusCode).toBe(202);
      const blockerId = (blocker.json() as { job: { jobId: string } }).job.jobId;
      const rejected = await app.inject({
        method: "POST",
        url: `/api/v1/games/${snapshotSlug}/snapshot`,
        headers: auth,
        payload: {},
      });
      expect(rejected.statusCode).toBe(409);
      expect(rejected.json()).toMatchObject({ error: "invalid_state" });
      await app.inject({
        method: "POST",
        url: `/api/v1/games/${snapshotSlug}/jobs/${blockerId}/cancel`,
        headers: adminAuth,
      });

      const written = await app.inject({
        method: "POST",
        url: `/api/v1/games/${snapshotSlug}/snapshot`,
        headers: auth,
        payload: {},
      });
      expect(written.statusCode).toBe(200);
      expect(written.json()).toMatchObject({ manifest: { action: "snapshot" } });

      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}/snapshots`,
        headers: auth,
      });
      expect(listed.statusCode).toBe(200);
      const body = listed.json() as {
        dir: string;
        snapshots: { snapshotId: string; parts: number }[];
      };
      expect(body.dir.startsWith(root)).toBe(true);
      expect(body.snapshots).toHaveLength(1);
      const snapshotId = body.snapshots[0]?.snapshotId ?? "";
      expect(body.snapshots[0]?.parts).toBeGreaterThan(0);

      const manifestOnly = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}/snapshots/${snapshotId}`,
        headers: auth,
      });
      expect(manifestOnly.statusCode).toBe(200);
      expect(manifestOnly.json()).toMatchObject({ part: null, content: null });

      const part = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}/snapshots/${snapshotId}?part=game.json`,
        headers: auth,
      });
      expect(part.statusCode).toBe(200);
      expect(JSON.parse((part.json() as { content: string }).content)).toMatchObject({
        slug: snapshotSlug,
      });

      // 份名走 manifest.parts 白名单，不接受任意路径。
      const escaped = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}/snapshots/${snapshotId}?part=${encodeURIComponent("../game.json")}`,
        headers: auth,
      });
      expect(escaped.statusCode).toBe(404);

      const missing = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}/snapshots/nope`,
        headers: auth,
      });
      expect(missing.statusCode).toBe(404);

      // 读档：源局自动放弃隐藏，新局归源局的局主（运维代跑也一样）。
      const forked = await app.inject({
        method: "POST",
        url: `/api/v1/games/${snapshotSlug}/snapshots/${snapshotId}/restore`,
        headers: adminAuth,
        payload: { slug: forkSlug },
      });
      expect(forked.statusCode).toBe(200);
      const forkedBody = forked.json() as {
        from: { snapshotId: string; game: string };
        game: { id: string; slug: string };
      };
      expect(forkedBody.from).toMatchObject({ snapshotId, game: snapshotSlug });
      expect(forkedBody.game.id).not.toBe("");

      const forkedView = await app.inject({
        method: "GET",
        url: `/api/v1/games/${forkSlug}`,
        headers: auth,
      });
      expect(forkedView.statusCode).toBe(200);

      const hidden = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}`,
        headers: auth,
      });
      expect(hidden.statusCode).toBe(403);
      const hiddenSnapshots = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}/snapshots`,
        headers: auth,
      });
      expect(hiddenSnapshots.statusCode).toBe(403);

      const playerList = await app.inject({
        method: "GET",
        url: "/api/v1/games?limit=100",
        headers: auth,
      });
      const playerSlugs = (playerList.json() as { games: { slug: string }[] }).games.map(
        (game) => game.slug,
      );
      expect(playerSlugs).not.toContain(snapshotSlug);
      expect(playerSlugs).toContain(forkSlug);

      const adminList = await app.inject({
        method: "GET",
        url: "/api/v1/games?limit=100",
        headers: adminAuth,
      });
      const sourceRow = (adminList.json() as { games: Record<string, unknown>[] }).games.find(
        (game) => game.slug === snapshotSlug,
      );
      expect(sourceRow).toMatchObject({ abandonedAt: expect.any(String) });

      const adminSnapshots = await app.inject({
        method: "GET",
        url: `/api/v1/games/${snapshotSlug}/snapshots`,
        headers: adminAuth,
      });
      expect(adminSnapshots.statusCode).toBe(200);
      expect(adminSnapshots.json()).toMatchObject({
        snapshots: [expect.objectContaining({ snapshotId })],
      });
    } finally {
      if (previous === undefined) {
        process.env.SNAPSHOTS_DIR = undefined;
        delete process.env.SNAPSHOTS_DIR;
      } else {
        process.env.SNAPSHOTS_DIR = previous;
      }
      await rm(root, { recursive: true, force: true });
    }
  });

  it("建局导出的 system prompt 按局认领、整包读回，目录名越界读不到", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-trpg-prompts-api-"));
    const previous = process.env.PROMPTS_DIR;
    process.env.PROMPTS_DIR = root;
    const slug = `${SLUG}-prompt`;
    try {
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/games",
        headers: auth,
        payload: { seed: "dark-fantasy:bell-monastery", slug },
      });
      expect(created.statusCode).toBe(200);

      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/games/${slug}/prompts`,
        headers: auth,
      });
      expect(listed.statusCode).toBe(200);
      const body = listed.json() as {
        dir: string;
        bundles: {
          id: string;
          createdAt: string;
          counts: { world: number; functions: number; stages: number; actors: number };
        }[];
      };
      expect(body.dir.startsWith(root)).toBe(true);
      expect(body.bundles).toHaveLength(1);
      const bundle = body.bundles[0];
      expect(bundle?.counts).toMatchObject({ world: 1 });
      expect(bundle?.counts.functions).toBeGreaterThan(0);
      expect(bundle?.counts.stages).toBeGreaterThan(1);
      expect(bundle?.counts.actors).toBeGreaterThan(1);

      const content = await app.inject({
        method: "GET",
        url: `/api/v1/games/${slug}/prompts/${encodeURIComponent(bundle?.id ?? "")}`,
        headers: auth,
      });
      expect(content.statusCode).toBe(200);
      const files = (
        content.json() as { id: string; files: { kind: string; path: string; content: string }[] }
      ).files;
      const counts = bundle?.counts ?? { world: 0, functions: 0, stages: 0, actors: 0 };
      expect(files).toHaveLength(counts.world + counts.functions + counts.stages + counts.actors);
      expect(files[0]?.kind).toBe("world");
      expect(files[0]?.path.endsWith(".md")).toBe(true);
      expect(files[0]?.content).toContain("你扮演世界");

      // 同一份导出只属于建它的那一局：目录名一样，认领靠 manifest 里的 slug。
      const other = await app.inject({
        method: "GET",
        url: `/api/v1/games/${SLUG}/prompts`,
        headers: auth,
      });
      expect((other.json() as { bundles: unknown[] }).bundles).toHaveLength(0);

      // 目录名不在清单里就 404：读名字，不拼路径。
      const escaped = await app.inject({
        method: "GET",
        url: `/api/v1/games/${slug}/prompts/${encodeURIComponent("../..")}`,
        headers: auth,
      });
      expect(escaped.statusCode).toBe(404);
    } finally {
      if (previous === undefined) {
        delete process.env.PROMPTS_DIR;
      } else {
        process.env.PROMPTS_DIR = previous;
      }
      await rm(root, { recursive: true, force: true });
    }
  });

  it("本局回顾清单按 slug 认领文件，读不到未列出的名字", async () => {
    const listed = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/recaps`,
      headers: auth,
    });
    expect(listed.statusCode).toBe(200);
    const body = listed.json() as { dir: string; recaps: unknown[] };
    expect(typeof body.dir).toBe("string");
    expect(Array.isArray(body.recaps)).toBe(true);

    const missing = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/recaps/nope.md`,
      headers: auth,
    });
    expect(missing.statusCode).toBe(404);
  });

  it("局列表带元信息，且只含当前身份名下的局", async () => {
    const listSlug = `${SLUG}-list`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:crow-grave", slug: listSlug },
    });
    expect(created.statusCode).toBe(200);

    // 别人的局：直接插一行，避开建局路径——这条用例只验证列表的可见性口径。
    const otherUser = {
      id: randomUUID(),
      username: `other-${listSlug}`,
      displayName: "别人",
    };
    await handle.db.insert(users).values(otherUser);
    await handle.db.insert(games).values({
      id: randomUUID(),
      ownerId: otherUser.id,
      slug: `${listSlug}-foreign`,
      name: "别人的局",
      contentVersion: "test",
    });

    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/games?limit=100",
      headers: auth,
    });
    expect(listed.statusCode).toBe(200);

    const body = listed.json() as {
      games: {
        slug: string;
        status: string;
        closeReason: string | null;
        turnClock: number;
        roundClock: number;
        version: number;
        updatedAt: string;
      }[];
    };
    const slugs = body.games.map((game) => game.slug);
    expect(slugs).toContain(listSlug);
    expect(slugs).not.toContain(`${listSlug}-foreign`);

    const mine = body.games.find((game) => game.slug === listSlug);
    expect(mine).toMatchObject({
      status: "active",
      closeReason: null,
      version: 0,
      turnClock: 0,
      roundClock: 0,
      updatedAt: expect.any(String),
    });

    // 列表只说「跑到哪」：作业状态属于局控制台的 `GET /jobs`，不再混进这一行。
    const queued = await app.inject({
      method: "POST",
      url: `/api/v1/games/${listSlug}/actors/${encodeURIComponent("收尸人卡尔")}/turns`,
      headers: auth,
      payload: {},
    });
    expect(queued.statusCode).toBe(202);
    const withQueued = await app.inject({
      method: "GET",
      url: "/api/v1/games?limit=100",
      headers: auth,
    });
    const queuedRow = (withQueued.json() as { games: Record<string, unknown>[] }).games.find(
      (game) => game.slug === listSlug,
    );
    expect(queuedRow).not.toHaveProperty("activeJob");

    // 状态过滤直接作用在列表上：这一局还没关闭，不该出现在 closed 里。
    const closed = await app.inject({
      method: "GET",
      url: "/api/v1/games?status=closed&limit=100",
      headers: auth,
    });
    expect((closed.json() as { games: { slug: string }[] }).games.map((g) => g.slug)).not.toContain(
      listSlug,
    );
  });

  it("放弃存档：有活跃作业时拒绝，放弃后局主不可见、运维仍可见", async () => {
    const slug = `${SLUG}-abandon`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:crow-grave", slug },
    });
    expect(created.statusCode).toBe(200);

    const probe = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/probe`,
      headers: auth,
      payload: { owner: "world", message: "在吗？" },
    });
    expect(probe.statusCode).toBe(202);
    const jobId = (probe.json() as { job: { jobId: string } }).job.jobId;

    const blocked = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/abandon`,
      headers: auth,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ error: "invalid_state" });

    await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/jobs/${jobId}/cancel`,
      headers: adminAuth,
    });

    const byAdmin = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/abandon`,
      headers: adminAuth,
    });
    expect(byAdmin.statusCode).toBe(403);

    const abandoned = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/abandon`,
      headers: auth,
    });
    expect(abandoned.statusCode).toBe(200);
    expect(abandoned.json()).toEqual({ abandoned: true });

    const repeated = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/abandon`,
      headers: auth,
    });
    expect(repeated.json()).toEqual({ abandoned: false });

    const playerList = await app.inject({
      method: "GET",
      url: "/api/v1/games?limit=100",
      headers: auth,
    });
    expect(
      (playerList.json() as { games: { slug: string }[] }).games.map((game) => game.slug),
    ).not.toContain(slug);

    for (const url of [`/api/v1/games/${slug}`, `/api/v1/games/${slug}/state`]) {
      const denied = await app.inject({ method: "GET", url, headers: auth });
      expect(denied.statusCode).toBe(403);
    }

    const adminList = await app.inject({
      method: "GET",
      url: "/api/v1/games?limit=100",
      headers: adminAuth,
    });
    const adminRow = (adminList.json() as { games: Record<string, unknown>[] }).games.find(
      (game) => game.slug === slug,
    );
    expect(adminRow).toMatchObject({
      status: "active",
      abandonedAt: expect.any(String),
    });

    const adminView = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}`,
      headers: adminAuth,
    });
    expect(adminView.statusCode).toBe(200);
  });

  it("关闭只对运维开放，且对局主静默", async () => {
    const slug = `${SLUG}-close`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:crow-grave", slug },
    });
    expect(created.statusCode).toBe(200);

    const before = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}/messages`,
      headers: auth,
    });
    const beforeMessages = (before.json() as { messages: unknown[] }).messages;

    const byOwner = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/close`,
      headers: auth,
      payload: { reason: "玩家想关闭" },
    });
    expect(byOwner.statusCode).toBe(403);

    const missingReason = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/close`,
      headers: adminAuth,
      payload: {},
    });
    expect(missingReason.statusCode).toBe(400);

    const closed = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/close`,
      headers: adminAuth,
      payload: { reason: "测试环境回收" },
    });
    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toEqual({ closed: true });

    const repeated = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/close`,
      headers: adminAuth,
      payload: { reason: "另一个原因" },
    });
    expect(repeated.json()).toEqual({ closed: false });

    const after = await app.inject({
      method: "GET",
      url: `/api/v1/games/${slug}/messages`,
      headers: auth,
    });
    expect((after.json() as { messages: unknown[] }).messages).toEqual(beforeMessages);

    const ownerList = await app.inject({
      method: "GET",
      url: "/api/v1/games?status=closed&limit=100",
      headers: auth,
    });
    const ownerRow = (ownerList.json() as { games: Record<string, unknown>[] }).games.find(
      (game) => game.slug === slug,
    );
    expect(ownerRow).toMatchObject({ status: "closed", closeReason: null, closedBy: null });

    const adminList = await app.inject({
      method: "GET",
      url: "/api/v1/games?status=closed&limit=100",
      headers: adminAuth,
    });
    const adminRow = (adminList.json() as { games: Record<string, unknown>[] }).games.find(
      (game) => game.slug === slug,
    );
    expect(adminRow).toMatchObject({
      status: "closed",
      closeReason: "测试环境回收",
      closedBy: ADMIN_USER.username,
    });

    const ownerDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/games/${slug}`,
      headers: auth,
    });
    expect(ownerDelete.statusCode).toBe(403);
  });

  it("节点自述给出进程、数据库与轨迹目录，且不含凭据", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/status",
      headers: adminAuth,
    });
    expect(response.statusCode).toBe(200);

    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      listen: { host: expect.any(String), port: expect.any(Number) },
      process: {
        pid: expect.any(Number),
        nodeVersion: expect.any(String),
        startedAt: expect.any(String),
        uptimeSeconds: expect.any(Number),
      },
      trace: {
        enabled: expect.any(Boolean),
        dir: expect.any(String),
        gameDirs: expect.any(Number),
      },
    });
    expect((body.database as { name: string }).name.length).toBeGreaterThan(0);

    const password = new URL(process.env.TEST_DATABASE_URL ?? "").password;
    if (password.length > 0) {
      expect(JSON.stringify(body)).not.toContain(password);
    }

    const anonymous = await app.inject({ method: "GET", url: "/api/v1/status" });
    expect(anonymous.statusCode).toBe(401);
  });

  it("局列表要求登录", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/games" });
    expect(response.statusCode).toBe(401);
  });

  it("运维看全库、玩家只看自己，机器级读数只对运维开放", async () => {
    const otherUser = {
      id: randomUUID(),
      username: `outsider-${SLUG}`,
      displayName: "第三方",
    };
    await handle.db.insert(users).values(otherUser);
    const otherGameId = randomUUID();
    await handle.db.insert(games).values({
      id: otherGameId,
      ownerId: otherUser.id,
      slug: `${SLUG}-outsider`,
      name: "别人的局",
      contentVersion: "test",
    });

    const adminMe = await app.inject({ method: "GET", url: "/api/v1/me", headers: adminAuth });
    expect(adminMe.json()).toMatchObject({ user: { isAdmin: true } });

    // 运维：列表里有别人的局，也能直接打开自己并不拥有的那一局。
    const adminList = await app.inject({
      method: "GET",
      url: "/api/v1/games?limit=100",
      headers: adminAuth,
    });
    expect(
      (adminList.json() as { games: { slug: string; ownerUsername: string }[] }).games,
    ).toContainEqual(
      expect.objectContaining({ slug: `${SLUG}-outsider`, ownerUsername: otherUser.username }),
    );
    const adminRead = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}`,
      headers: adminAuth,
    });
    expect(adminRead.statusCode).toBe(200);

    // 玩家：列表里没有，打开别人的局是 403（不是 404——局存在，但没有权限）。
    const playerList = await app.inject({
      method: "GET",
      url: "/api/v1/games?limit=100",
      headers: auth,
    });
    expect(
      (playerList.json() as { games: { slug: string }[] }).games.map((game) => game.slug),
    ).not.toContain(`${SLUG}-outsider`);
    const playerRead = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}-outsider`,
      headers: auth,
    });
    expect(playerRead.statusCode).toBe(403);
    const playerBuild = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}-outsider/build`,
      headers: auth,
    });
    expect(playerBuild.statusCode).toBe(403);
    const playerGraph = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}-outsider/graph`,
      headers: auth,
    });
    expect(playerGraph.statusCode).toBe(403);

    // 机器级读数（轨迹、节点自述）只对运维开放。
    const playerTraces = await app.inject({
      method: "GET",
      url: "/api/v1/traces?limit=1",
      headers: auth,
    });
    expect(playerTraces.statusCode).toBe(403);
    const adminTraces = await app.inject({
      method: "GET",
      url: "/api/v1/traces?limit=1",
      headers: adminAuth,
    });
    expect(adminTraces.statusCode).toBe(200);
    const playerStatus = await app.inject({
      method: "GET",
      url: "/api/v1/status",
      headers: auth,
    });
    expect(playerStatus.statusCode).toBe(403);

    await handle.db.delete(games).where(eq(games.id, otherGameId));
    await handle.db.delete(users).where(eq(users.id, otherUser.id));
  });

  it("不存在的局返回 404 而不是 500", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/games/no-such-game",
      headers: auth,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: "not_found" });
  });

  it("尸体收尾列表是控制面投影，空局返回空数组", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/games/${SLUG}/corpse-tasks`,
      headers: auth,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ corpseTasks: [] });
  });

  it("死亡补跑：没有死者就没有宣布、也没有作业", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/turns/deaths`,
      headers: auth,
      payload: {},
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ deaths: [], jobs: [] });
  });

  it("死亡补跑只宣布与入队：请求里没有收尾结果", async () => {
    const slug = `${SLUG}-deaths`;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/games",
      headers: auth,
      payload: { seed: "dark-fantasy:broken-bridge-inn", slug },
    });
    expect(created.statusCode).toBe(200);
    const traveler = (await getGameState(handle.db, slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "无名旅人");
    if (!traveler) {
      throw new Error("缺少无名旅人");
    }
    // 直接把人打倒：这一条只验「宣布 + 入队」，不碰推理。
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, traveler.id));

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/games/${slug}/turns/deaths`,
      headers: auth,
      payload: {},
    });
    expect(response.statusCode).toBe(202);
    const body = response.json() as {
      deaths: { actorName: string; declaration: { declared: boolean }; settlement?: unknown }[];
      jobs: { jobId: string; kind: string }[];
    };
    expect(body.deaths).toEqual([{ actorName: "无名旅人", declaration: { declared: true } }]);
    // 请求里没跑收尾：报告没有 settlement，推理在作业里。
    expect(body.deaths[0]?.settlement).toBeUndefined();
    expect(body.jobs).toHaveLength(1);
    expect(body.jobs[0]).toMatchObject({ kind: CORPSE_JOB });
  });

  it("尸体收尾的入队端点：没有已宣布的死者就返回空作业表", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/turns/deaths/jobs`,
      headers: auth,
      payload: {},
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ jobs: [] });
  });

  it("跨局作业总览只有运维能读，作业行折回它属于哪一局", async () => {
    const queued = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/actors/拾骨人伊莱/actions`,
      headers: auth,
      payload: { actions: [{ kind: "wait" }] },
    });
    expect(queued.statusCode).toBe(202);
    const jobId = (queued.json() as { job: { jobId: string } }).job.jobId;

    // 跨局读数属于「这台机器」，玩家看不到别人局里在跑什么。
    const denied = await app.inject({ method: "GET", url: "/api/v1/jobs", headers: auth });
    expect(denied.statusCode).toBe(403);

    const overview = await app.inject({
      method: "GET",
      url: "/api/v1/jobs",
      headers: adminAuth,
    });
    expect(overview.statusCode).toBe(200);
    expect((overview.json() as { jobs: unknown[] }).jobs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          game: expect.objectContaining({ slug: SLUG }),
          job: expect.objectContaining({ jobId, status: "pending" }),
        }),
      ]),
    );

    // 收尾：排队中的当场撤（不跑 worker，别的用例留着的那条别被我顺手消费掉）。
    const canceled = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/jobs/${jobId}/cancel`,
      headers: adminAuth,
    });
    expect(canceled.statusCode).toBe(200);

    // 终态不在总览里：它是「现在有什么在跑」。
    const after = await app.inject({ method: "GET", url: "/api/v1/jobs", headers: adminAuth });
    const afterJobs = (after.json() as { jobs: { job: { jobId: string } }[] }).jobs;
    expect(afterJobs.map((entry) => entry.job.jobId)).not.toContain(jobId);
  });

  it("本局回顾入队一次；同一局还在跑时再入队回 409", async () => {
    const first = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/recap`,
      headers: adminAuth,
      payload: {},
    });
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({ job: { kind: "game.recap", status: "pending" } });
    const jobId = (first.json() as { job: { jobId: string } }).job.jobId;

    const second = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/recap`,
      headers: adminAuth,
      payload: {},
    });
    expect(second.statusCode).toBe(409);

    // 收尾：排队中的作业当场撤，链释放；后面的用例不该看见它。
    const canceled = await app.inject({
      method: "POST",
      url: `/api/v1/games/${SLUG}/jobs/${jobId}/cancel`,
      headers: adminAuth,
    });
    expect(canceled.statusCode).toBe(200);
    expect(canceled.json()).toMatchObject({ outcome: "canceled", job: { status: "canceled" } });
  });

  it("OpenAPI 收录动作、行动轮与轨迹端点", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const paths = response.json().paths as Record<string, unknown>;
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/actors/{actor}/actions");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/abandon");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/close");
    expect(Object.keys(paths)).not.toContain("/api/v1/games/{game}/end");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/turns/world");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/turns/appearance/jobs");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/turns/deaths/jobs");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/corpse-tasks");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/rounds");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/rounds/{round}/complete");
    expect(Object.keys(paths)).toContain("/api/v1/traces");
    expect(Object.keys(paths)).toContain("/api/v1/jobs");
    expect(Object.keys(paths)).toContain("/api/v1/games/{game}/recap");
  });
});
