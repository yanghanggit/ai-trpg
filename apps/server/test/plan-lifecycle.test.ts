/**
 * 计划生命周期：建（定型 + 校验）→ 读 → 执行消费 / 放弃；失败不留可执行计划。
 *
 * 覆盖服务层直连与 HTTP + 作业两条路径，以及所有会 plan 的层（actor / stage / world）。
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { DEFAULT_SERVER_PORT } from "@ai-trpg/shared";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import type { DatabaseHandle } from "../src/db/connect";
import { openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors, turnPlans } from "../src/db/schema";
import type { Env } from "../src/env";
import { getGameState } from "../src/game/game-state";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { getGameMemories } from "../src/game/memory/store";
import { createJobRegistry } from "../src/game-ops/jobs";
import { enqueuePlanCreate } from "../src/game-ops/plan-jobs";
import { PLAN_JOB } from "../src/game-ops/plan-kinds";
import type { PlanCreateInput } from "../src/game-ops/plans";
import {
  createTurnPlanOp,
  deleteTurnPlanOp,
  executeTurnPlanOp,
  readTurnPlanOp,
} from "../src/game-ops/plans";
import { closeGameOp, deleteGameOp, takeControlOp } from "../src/game-ops/play";
import { TURN_QUEUE } from "../src/game-ops/turn-jobs";
import { DEVELOPER_USER } from "../src/identity";
import { JobStore } from "../src/jobs/store";
import { JobWorker } from "../src/jobs/worker";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { loginAs } from "./auth";
import { createGameWithoutActorControls } from "./engine-game";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const testEnv: Env = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: DEFAULT_SERVER_PORT,
  CORS_ORIGINS: "*",
  LOG_LEVEL: "silent",
  DEEPSEEK_MAX_CONCURRENCY: 4,
};

function tool(name: string, args: Record<string, unknown> = {}) {
  return {
    id: `call-${name}`,
    type: "function" as const,
    function: { name, arguments: JSON.stringify(args) },
  };
}

class ScriptedService implements ChatCompletionService {
  constructor(private readonly calls: ReturnType<typeof tool>[]) {}
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls: this.calls },
      finishReason: "tool_calls",
      toolCalls: this.calls,
    });
  }
}

const waitService = new ScriptedService([tool("wait"), tool("finish_actor_turn")]);
const emptyStageService = new ScriptedService([tool("finish_stage_turn")]);
const emptyWorldService = new ScriptedService([tool("finish_world_turn")]);
const rejectedService = new ScriptedService([
  tool("say", { targetSignatureSeq: 9999, message: "有人吗。" }),
  tool("finish_actor_turn"),
]);
const services = (service: ChatCompletionService) => ({
  service,
  inferenceService: service,
});

describe.skipIf(!testDatabaseUrl)("计划生命周期", () => {
  let handle: DatabaseHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: { authorization: string };

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
    app = await buildApp(testEnv, () => handle.db, { logger: false });
    auth = { authorization: (await loginAs(app, DEVELOPER_USER.username)).authorization };
  });

  afterAll(async () => {
    await app.close();
    await handle.pool.end();
  });

  async function freshGame(name: string) {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: TEST_WORLD,
    });
    return created.game.slug;
  }

  async function planCount(): Promise<number> {
    return (await handle.db.select().from(turnPlans)).length;
  }

  function makeWorker(service: ChatCompletionService): JobWorker {
    return new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ ...services(service) }),
      }),
      { queues: [TURN_QUEUE], cancelPollIntervalMs: 10 },
    );
  }

  it("玩家计划：建 → 读 → 执行消费；执行后读不到，可显式放弃", async () => {
    const game = await freshGame("计划玩家局");
    await takeControlOp(handle.db, game, "守烬人");
    const input: PlanCreateInput = {
      kind: "actor",
      actor: "守烬人",
      control: "player",
      turn: { actions: [{ kind: "wait" }] },
    };

    const created = await createTurnPlanOp(handle.db, game, input, services(waitService));
    expect(created.plan).toMatchObject({
      kind: "actor",
      status: "ready",
      subject: { kind: "actor", name: "守烬人" },
      control: "player",
    });
    expect(created.plan.plan).toEqual({ actions: [{ kind: "wait" }] });
    expect((await readTurnPlanOp(handle.db, game, created.plan.id)).plan.id).toBe(created.plan.id);

    const before = await getGameState(handle.db, game);
    const executed = await executeTurnPlanOp(
      handle.db,
      game,
      created.plan.id,
      services(waitService),
    );
    expect(executed.kind).toBe("actor");
    expect(executed.result.ok).toBe(true);
    expect((await getGameState(handle.db, game)).game.turnClock).toBe(before.game.turnClock + 1);
    await expect(readTurnPlanOp(handle.db, game, created.plan.id)).rejects.toThrow("计划不存在");

    const another = await createTurnPlanOp(handle.db, game, input, services(waitService));
    expect(await deleteTurnPlanOp(handle.db, game, another.plan.id)).toEqual({
      deleted: another.plan.id,
    });
    await expect(readTurnPlanOp(handle.db, game, another.plan.id)).rejects.toThrow("计划不存在");
  });

  it("agent 计划校验失败：写拒绝记忆、不存计划", async () => {
    const game = await freshGame("计划拒绝局");
    const before = await planCount();
    await expect(
      createTurnPlanOp(
        handle.db,
        game,
        { kind: "actor", actor: "守烬人", control: "agent" },
        services(rejectedService),
      ),
    ).rejects.toThrow();
    expect(await planCount()).toBe(before);
    const state = await getGameState(handle.db, game);
    const memories = await getGameMemories(handle.db, state.game.id);
    const actorMemory = memories.find((memory) => memory.ownerType === "actor");
    expect(actorMemory?.messages.at(-1)?.metadata).toMatchObject({
      kind: MEMORY_KINDS.actionRejected,
    });
  });

  it("stage / world 计划：空计划合法，执行照旧推时刻并消费", async () => {
    const game = await freshGame("计划舞台世界局");
    const stagePlan = await createTurnPlanOp(
      handle.db,
      game,
      { kind: "stage", stage: "灰烬门廊" },
      services(emptyStageService),
    );
    expect(stagePlan.plan.plan).toEqual({ actions: [] });

    const before = await getGameState(handle.db, game);
    const staged = await executeTurnPlanOp(
      handle.db,
      game,
      stagePlan.plan.id,
      services(emptyStageService),
    );
    expect(staged.kind).toBe("stage");
    expect(staged.result.ok).toBe(true);
    expect((await getGameState(handle.db, game)).game.turnClock).toBe(before.game.turnClock + 1);

    const worldPlan = await createTurnPlanOp(
      handle.db,
      game,
      { kind: "world" },
      services(emptyWorldService),
    );
    expect(worldPlan.plan.plan).toEqual({ actions: [] });
    const clockBeforeWorld = (await getGameState(handle.db, game)).game.turnClock;
    const world = await executeTurnPlanOp(
      handle.db,
      game,
      worldPlan.plan.id,
      services(emptyWorldService),
    );
    expect(world.kind).toBe("world");
    expect(world.result.ok).toBe(true);
    expect((await getGameState(handle.db, game)).game.turnClock).toBe(clockBeforeWorld + 1);
  });

  it("执行被拒也会消费计划", async () => {
    const game = await freshGame("计划执行被拒局");
    await takeControlOp(handle.db, game, "守烬人");
    const created = await createTurnPlanOp(
      handle.db,
      game,
      {
        kind: "actor",
        actor: "守烬人",
        control: "player",
        turn: { actions: [{ kind: "wait" }] },
      },
      services(waitService),
    );
    // 关局之后执行：落账事务拒绝，计划仍被消费掉。
    await closeGameOp(handle.db, game, {
      reason: "测试关闭",
      closedBy: "developer",
    });
    await expect(
      executeTurnPlanOp(handle.db, game, created.plan.id, services(waitService)),
    ).rejects.toThrow();
    expect(await planCount()).toBe(0);
  });

  it("执行当期复核失败：整份拒绝、写 action_rejected 并消费计划", async () => {
    const game = await freshGame("计划执行复核局");
    await takeControlOp(handle.db, game, "守烬人");
    const created = await createTurnPlanOp(
      handle.db,
      game,
      {
        kind: "actor",
        actor: "守烬人",
        control: "player",
        turn: { actions: [{ kind: "examine", target: "提灯修士" }] },
      },
      services(waitService),
    );
    const state = await getGameState(handle.db, game);
    const target = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const otherStage = state.world.stages.find((stage) => stage.name === "断钟中殿");
    if (!target || !otherStage) {
      throw new Error("测试世界缺少目标或另一舞台");
    }
    await handle.db.update(actors).set({ stageId: otherStage.id }).where(eq(actors.id, target.id));

    const executed = await executeTurnPlanOp(
      handle.db,
      game,
      created.plan.id,
      services(waitService),
    );
    expect(executed.result.ok).toBe(false);
    await expect(readTurnPlanOp(handle.db, game, created.plan.id)).rejects.toThrow("计划不存在");
    const memories = await getGameMemories(handle.db, state.game.id);
    const actorMemory = memories.find((memory) => memory.ownerType === "actor");
    expect(actorMemory?.messages.at(-1)?.metadata).toMatchObject({
      kind: MEMORY_KINDS.actionRejected,
    });
  });

  it("HTTP 三步：POST 建（作业）→ GET 读 → POST 执行（作业）→ 计划消失", async () => {
    const game = await freshGame("计划 HTTP 局");
    await takeControlOp(handle.db, game, "守烬人");

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/games/${game}/plans`,
      headers: auth,
      payload: {
        kind: "actor",
        actor: "守烬人",
        control: "player",
        actions: [{ kind: "wait" }],
      },
    });
    expect(created.statusCode).toBe(202);
    const createdBody = created.json() as {
      plan: { id: string; status: string };
      job: { jobId: string; kind: string };
    };
    expect(createdBody.plan.status).toBe("planning");
    expect(createdBody.job.kind).toBe(PLAN_JOB.create);

    await makeWorker(waitService).runOnce();
    const read = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans/${createdBody.plan.id}`,
      headers: auth,
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      plan: { id: createdBody.plan.id, status: "ready", control: "player" },
    });

    const execute = await app.inject({
      method: "POST",
      url: `/api/v1/games/${game}/plans/${createdBody.plan.id}/execute`,
      headers: auth,
      payload: {},
    });
    expect(execute.statusCode).toBe(202);
    await makeWorker(waitService).runOnce();

    const gone = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans/${createdBody.plan.id}`,
      headers: auth,
    });
    expect(gone.statusCode).toBe(404);

    const executeJob = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/jobs/${(execute.json() as { job: { jobId: string } }).job.jobId}`,
      headers: auth,
    });
    expect(executeJob.json()).toMatchObject({
      job: { status: "succeeded", result: { ok: true, planId: createdBody.plan.id } },
    });
  });

  it("HTTP 建计划失败：作业失败交代原因，planning 行被清掉", async () => {
    const game = await freshGame("计划 HTTP 拒绝局");
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/games/${game}/plans`,
      headers: auth,
      payload: { kind: "actor", actor: "守烬人", control: "agent" },
    });
    expect(created.statusCode).toBe(202);
    const planId = (created.json() as { plan: { id: string } }).plan.id;

    await makeWorker(rejectedService).runOnce();
    const gone = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans/${planId}`,
      headers: auth,
    });
    expect(gone.statusCode).toBe(404);

    const jobId = (created.json() as { job: { jobId: string } }).job.jobId;
    const job = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/jobs/${jobId}`,
      headers: auth,
    });
    expect(job.json()).toMatchObject({
      job: { status: "failed", errorCode: "invalid_action" },
    });
  });

  it("计划列表：可按状态 / 类型 / 主体筛，放弃或消费后消失", async () => {
    const game = await freshGame("计划列表局");
    await takeControlOp(handle.db, game, "守烬人");
    const playerPlan = await createTurnPlanOp(
      handle.db,
      game,
      {
        kind: "actor",
        actor: "守烬人",
        control: "player",
        turn: { actions: [{ kind: "wait" }] },
      },
      services(waitService),
    );
    const stagePlan = await createTurnPlanOp(
      handle.db,
      game,
      { kind: "stage", stage: "灰烬门廊" },
      services(emptyStageService),
    );

    const all = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans`,
      headers: auth,
    });
    expect(all.statusCode).toBe(200);
    expect(all.json()).toMatchObject({
      plans: [
        expect.objectContaining({
          id: stagePlan.plan.id,
          kind: "stage",
          status: "ready",
          createdAt: expect.any(String),
        }),
        expect.objectContaining({
          id: playerPlan.plan.id,
          kind: "actor",
          control: "player",
        }),
      ],
    });

    const byActor = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans?kind=actor&actor=${encodeURIComponent("守烬人")}`,
      headers: auth,
    });
    expect((byActor.json() as { plans: { id: string }[] }).plans.map((plan) => plan.id)).toEqual([
      playerPlan.plan.id,
    ]);

    const byStage = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans?kind=stage&stage=${encodeURIComponent("灰烬门廊")}`,
      headers: auth,
    });
    expect((byStage.json() as { plans: { id: string }[] }).plans.map((plan) => plan.id)).toEqual([
      stagePlan.plan.id,
    ]);

    const empty = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans?kind=world`,
      headers: auth,
    });
    expect((empty.json() as { plans: unknown[] }).plans).toEqual([]);

    const conflict = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans?actor=a&stage=s`,
      headers: auth,
    });
    expect(conflict.statusCode).toBe(400);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/games/${game}/plans/${playerPlan.plan.id}`,
      headers: auth,
    });
    expect(removed.statusCode).toBe(200);
    const after = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans?status=ready`,
      headers: auth,
    });
    expect((after.json() as { plans: { id: string }[] }).plans.map((plan) => plan.id)).toEqual([
      stagePlan.plan.id,
    ]);

    // 规划中也能列出；完成后转为 ready。
    const pending = await enqueuePlanCreate(handle.db, game, {
      kind: "actor",
      actor: "守烬人",
      control: "player",
      turn: { actions: [{ kind: "wait" }] },
    });
    const planning = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans?status=planning`,
      headers: auth,
    });
    expect((planning.json() as { plans: { id: string }[] }).plans.map((plan) => plan.id)).toEqual([
      pending.plan.id,
    ]);
    await makeWorker(waitService).runOnce();
    const ready = await app.inject({
      method: "GET",
      url: `/api/v1/games/${game}/plans?status=ready&actor=${encodeURIComponent("守烬人")}`,
      headers: auth,
    });
    expect((ready.json() as { plans: { id: string }[] }).plans.map((plan) => plan.id)).toContain(
      pending.plan.id,
    );
    await deleteTurnPlanOp(handle.db, game, pending.plan.id);
    await deleteTurnPlanOp(handle.db, game, stagePlan.plan.id);
  });

  it("删局级联清掉待执行计划", async () => {
    const game = await freshGame("计划删局局");
    await takeControlOp(handle.db, game, "守烬人");
    await createTurnPlanOp(
      handle.db,
      game,
      {
        kind: "actor",
        actor: "守烬人",
        control: "player",
        turn: { actions: [{ kind: "wait" }] },
      },
      services(waitService),
    );
    expect(await planCount()).toBeGreaterThan(0);
    await deleteGameOp(handle.db, game);
    expect(await planCount()).toBe(0);
  });
});
