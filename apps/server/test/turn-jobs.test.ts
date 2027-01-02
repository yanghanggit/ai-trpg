/**
 * 回合作业：入队、串行键、执行与失败码。
 *
 * 只覆盖作业这一层的行为——回合本身怎么结算由 `game` 的用例负责；这里用假服务把
 * worker 跑一批，确认「入队 → 执行 → 计数 / 结果 / 错误码」这条链闭合。
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { findActorByName } from "../src/game/actor-state/locate";
import type { DialogueJudge } from "../src/game/agents/dialogue-audit/types";
import { getGameState } from "../src/game/game-state";
import { getGameMeta } from "../src/game/persistence/games";
import { APPEARANCE_QUEUE } from "../src/game-ops/appearance-jobs";
import { CORPSE_QUEUE } from "../src/game-ops/corpse-jobs";
import { COMPACT_QUEUE, PROBE_QUEUE } from "../src/game-ops/inspect-jobs";
import { cancelJob, createJobRegistry, listJobs, readJob } from "../src/game-ops/jobs";
import { emptyTurn, takeControlOp } from "../src/game-ops/play";
import { enqueueRecapJob, RECAP_JOB, RECAP_QUEUE } from "../src/game-ops/recap-jobs";
import { completeRoundOp, createRoundOp, readRoundOp } from "../src/game-ops/round";
import {
  enqueueActorTurn,
  enqueueEmptyTurn,
  enqueuePlayerTurn,
  enqueueStageTurn,
  enqueueWorldTurn,
  stageTurnSerializationKey,
  TURN_QUEUE,
  worldTurnSerializationKey,
} from "../src/game-ops/turn-jobs";
import { DEVELOPER_USER } from "../src/identity";
import { JobStore } from "../src/jobs/store";
import { JobWorker } from "../src/jobs/worker";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { BlockingService } from "./blocking-service";
import { createGameWithoutActorControls } from "./engine-game";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 只提交一个动作的 actor 服务：计划能被接受，世界不变。 */
class WaitService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = [
      { id: "call-1", type: "function" as const, function: { name: "wait", arguments: "{}" } },
      {
        id: "call-2",
        type: "function" as const,
        function: { name: "finish_actor_turn", arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** 记录任务输入后提交 wait：用来确认临时指示穿过作业 payload 到达模型。 */
class CapturingWaitService extends WaitService {
  input = "";

  override async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.input = request.inputMessage;
    return super.complete(request);
  }
}

/**
 * 从不调用终结工具的 actor 服务：每次迭代都只写一个动作。
 *
 * 用来确认「没走终结工具也照常落账」，以及这件事留在作业结果里。
 */
class NoFinishService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = [
      { id: "call-1", type: "function" as const, function: { name: "wait", arguments: "{}" } },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** 只提交外观：文本随「淋湿」是否在输入里变化。 */
class VisibleStatusEffectAppearanceService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const appearance = request.inputMessage.includes("淋湿")
      ? "披着旧衬衣，靴口一圈深色。"
      : "披着旧衬衣，靴口是干的。";
    const toolCalls = [
      {
        id: "call-1",
        type: "function" as const,
        function: { name: "submit_appearance", arguments: JSON.stringify({ appearance }) },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** 提交一个落账必被拒的计划：目标序号不在场。 */
class RejectedPlanService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = [
      {
        id: "call-1",
        type: "function" as const,
        function: {
          name: "say",
          arguments: JSON.stringify({ targetSignatureSeq: 9999, message: "有人吗。" }),
        },
      },
      {
        id: "call-2",
        type: "function" as const,
        function: { name: "finish_actor_turn", arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** 只提交舞台的空计划：舞台回合允许本回合没有变化。 */
class EmptyPlanService implements ChatCompletionService {
  constructor(private readonly tool: "finish_stage_turn") {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = [
      {
        id: "call-1",
        type: "function" as const,
        function: { name: this.tool, arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("回合作业", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
  });

  afterAll(async () => {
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

  function makeWorker(service: ChatCompletionService, judge?: DialogueJudge): JobWorker {
    return new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service, inferenceService: service, ...(judge ? { judge } : {}) }),
      }),
      {
        queues: [TURN_QUEUE, CORPSE_QUEUE],
        // 测试里等不了默认的 1 秒：取消检查点调紧。
        cancelPollIntervalMs: 10,
      },
    );
  }

  /** 用给定服务跑一批 worker；返回处理掉的作业数。 */
  async function drain(
    service: ChatCompletionService = new WaitService(),
    judge?: DialogueJudge,
  ): Promise<number> {
    return makeWorker(service, judge).runOnce();
  }

  it("worker 默认监听注册表里出现过的队列：不用再手列清单", async () => {
    const registry = createJobRegistry({
      db: () => handle.db,
      services: () => ({ service: new WaitService(), inferenceService: new WaitService() }),
    });
    // 漏登记一个队列，它的作业就永远没人认领——这份断言盯的就是这件事。
    expect(registry.queues()).toEqual(
      [TURN_QUEUE, CORPSE_QUEUE, APPEARANCE_QUEUE, RECAP_QUEUE, PROBE_QUEUE, COMPACT_QUEUE].sort(),
    );
    expect(new JobWorker(new JobStore(handle.db), registry).queues).toEqual(registry.queues());
  });

  it("入队即返回，执行后落账并在账上留一行", async () => {
    const game = await freshGame("回合作业基本局");
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    const meta = await getGameMeta(handle.db, game);
    const state = await getGameState(handle.db, game);
    const leadActor = findActorByName(state, lead.actorName);
    const job = await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    expect(job).toMatchObject({
      kind: "turn.actor.agent",
      status: "pending",
      attempts: 0,
      maxAttempts: 1,
      serializationKey: stageTurnSerializationKey(meta.id, leadActor.stage.id),
    });

    expect(await drain()).toBe(1);

    const view = await readJob(handle.db, game, job.jobId);
    expect(view).toMatchObject({
      status: "succeeded",
      error: null,
      errorCode: null,
      // agent 回合跑完最后停在这一格：出计划 → 落账 → 结算。
      progress: { step: "finalizing" },
      result: { ok: true, actions: ["wait"], needsStage: false },
    });
    const after = (await readRoundOp(handle.db, game)).round;
    expect(after?.slots[0]?.acted).toBe(true);
  });

  it("agent 作业把临时指示带到这一回合的任务提示词", async () => {
    const game = await freshGame("回合作业临时指示局");
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    const service = new CapturingWaitService();
    const hint = "本回合只查看周围，不移动。";
    const job = await enqueueActorTurn(handle.db, game, { actor: lead.actorName, hint });
    expect(await drain(service)).toBe(1);

    const view = await readJob(handle.db, game, job.jobId);
    expect(view).toMatchObject({ status: "succeeded", result: { ok: true, actions: ["wait"] } });
    expect(service.input).toContain(`## 本回合临时指示\n${hint}`);
  });

  it("没调 finish_actor_turn：落账最后一次暂存，作业结果记下没走到终结", async () => {
    const game = await freshGame("回合作业未收尾局");
    await createRoundOp(handle.db, game);
    const lead = (await readRoundOp(handle.db, game)).round?.slots[0];
    if (lead === undefined) {
      throw new Error("行动轮没有条目");
    }

    const job = await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    expect(await drain(new NoFinishService())).toBe(1);

    const view = await readJob(handle.db, game, job.jobId);
    // 落账照做（wait 真的落了），只是记下这一回合不是模型决定要交的那一份。
    expect(view).toMatchObject({
      status: "succeeded",
      result: { ok: true, actions: ["wait"], loopSuccess: false },
    });
  });

  it("不同舞台可以同时入队；同一舞台仍共用一条车道", async () => {
    const game = await freshGame("回合作业舞台车道局");
    const { round } = await createRoundOp(handle.db, game);
    const state = await getGameState(handle.db, game);
    const byStage = new Map<string, string>();
    for (const entry of round.slots) {
      const { stage } = findActorByName(state, entry.actorName);
      if (!byStage.has(stage.id)) {
        byStage.set(stage.id, entry.actorName);
      }
    }
    const names = [...byStage.values()];
    expect(names.length).toBeGreaterThan(1);

    const jobs = await Promise.all(
      names.map((actor) => enqueueActorTurn(handle.db, game, { actor })),
    );
    expect(new Set(jobs.map((job) => job.serializationKey)).size).toBe(names.length);
    expect(await listJobs(handle.db, game)).toHaveLength(names.length);

    expect(await drain()).toBe(names.length);
    for (const job of jobs) {
      expect(await readJob(handle.db, game, job.jobId)).toMatchObject({ status: "succeeded" });
    }
  });

  it("入队落下的 game_id 与 payload 是同一份归属", async () => {
    const game = await freshGame("回合作业归属列局");
    const meta = await getGameMeta(handle.db, game);
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    // 两条入队路径：回合走 put，回顾直接调 store。
    await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    await enqueueRecapJob(handle.db, meta.id);

    const records = await new JobStore(handle.db).listRecords({ gameId: meta.id });
    expect(records).toHaveLength(2);
    for (const record of records) {
      expect((record.payload as { gameId?: string }).gameId).toBe(record.gameId);
    }

    const recap = records.find((record) => record.kind === RECAP_JOB);
    if (recap) {
      await new JobStore(handle.db).requestCancel(recap.jobId);
    }
    await drain();
  });

  it("列表按更新时间倒序、limit 如实截断：不同 kind 不再各取一份", async () => {
    const game = await freshGame("回合作业列表上限局");
    const meta = await getGameMeta(handle.db, game);
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    const turn = await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    // 错开一毫秒，更新时间倒序才可判——两行落在同一毫秒时顺序本来就说不清。
    await new Promise((resolve) => setTimeout(resolve, 5));
    const recap = await enqueueRecapJob(handle.db, meta.id);
    expect(recap).not.toBeNull();
    if (recap === null) {
      return;
    }

    // 四类作业共用一条列表查询：limit 是整张表的上限，不是每类各一份。
    const limited = await listJobs(handle.db, game, { limit: 1 });
    expect(limited).toHaveLength(1);
    expect(limited[0]).toMatchObject({ kind: RECAP_JOB });

    const all = await listJobs(handle.db, game);
    expect(all.map((job) => job.jobId).sort()).toEqual([turn.jobId, recap.jobId].sort());

    // 回顾作业不在这个 worker 的队列里：撤掉它，别留给后面的用例。
    await new JobStore(handle.db).requestCancel(recap.jobId);
    await drain();
  });

  it("同一舞台已有回合在跑时，第二个入队被拒；跑完释放", async () => {
    const game = await freshGame("回合作业串行局");
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    await expect(enqueueActorTurn(handle.db, game, { actor: lead.actorName })).rejects.toThrow(
      "已有回合在跑",
    );

    expect(await drain()).toBe(1);
    // 终态释放串行键：下一条照常入队，跑掉它，免得留给下个用例。
    await expect(
      enqueueActorTurn(handle.db, game, { actor: lead.actorName }),
    ).resolves.toMatchObject({ status: "pending" });
    expect(await drain()).toBe(1);
  });

  it("列这一局的活跃作业，并按局隔离", async () => {
    const game = await freshGame("回合作业列表局");
    const other = await freshGame("回合作业列表局-别局");
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    const queued = await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    const active = await listJobs(handle.db, game);
    expect(active.map((job) => job.jobId)).toEqual([queued.jobId]);
    // 别局看不到这条：作业只对本局可见。
    expect(await listJobs(handle.db, other)).toHaveLength(0);

    await drain();
    // 默认只列活跃的；跑完就不在列表里了。
    expect(await listJobs(handle.db, game)).toHaveLength(0);
    const hirecap = await listJobs(handle.db, game, { activeOnly: false });
    expect(hirecap).toHaveLength(1);
    expect(hirecap[0]).toMatchObject({ status: "succeeded", result: { ok: true } });
  });

  it("排队中的回合可以取消，撤掉后串行键释放", async () => {
    const game = await freshGame("回合作业取消局");
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    const job = await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    const canceled = await cancelJob(handle.db, game, job.jobId);
    expect(canceled).toMatchObject({ ok: true, job: { status: "canceled" } });

    // 终态不再占串行键。
    await expect(
      enqueueActorTurn(handle.db, game, { actor: lead.actorName }),
    ).resolves.toMatchObject({ status: "pending" });
    expect(await drain()).toBe(1);

    // 已经到终态的没有可撤的。
    expect(await cancelJob(handle.db, game, job.jobId)).toEqual({
      ok: false,
      reason: "finished",
    });
    expect(await cancelJob(handle.db, game, "not-a-uuid")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("执行中取消：中断模型调用、不落账、计数不变", async () => {
    const game = await freshGame("回合作业执行中取消局");
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }

    const service = new BlockingService();
    const job = await enqueueActorTurn(handle.db, game, { actor: lead.actorName });
    const running = makeWorker(service).runOnce();
    await service.isStarted;

    // 请求取消：作业已在跑，所以是「请求」而不是「当场撤」。
    const requested = await cancelJob(handle.db, game, job.jobId);
    expect(requested).toMatchObject({ ok: true, outcome: "requested" });
    expect(requested.ok && requested.job.cancelRequested).toBe(true);

    expect(await running).toBe(1);

    const view = await readJob(handle.db, game, job.jobId);
    expect(view).toMatchObject({
      status: "canceled",
      errorCode: "job_canceled",
      cancelRequested: true,
      result: null,
    });
    // 没落账，行动轮不计数——取消不是「跑完一个空回合」。
    const after = (await readRoundOp(handle.db, game)).round;
    expect(after?.slots[0]?.acted).toBe(false);
  });

  it("落账被拒的 actor 回合作业摘要不列未落账的动作", async () => {
    const game = await freshGame("回合作业被拒计划局");
    const job = await enqueueActorTurn(handle.db, game, { actor: "守烬人" });
    expect(await drain(new RejectedPlanService())).toBe(1);

    const view = await readJob(handle.db, game, job.jobId);
    expect(view).toMatchObject({
      status: "succeeded",
      result: { ok: false, actions: [], loopSuccess: true },
    });
  });

  it("执行期间上报阶段，终态仍以行为准", async () => {
    const game = await freshGame("回合作业进度局");
    await takeControlOp(handle.db, game, "守烬人");

    const job = await enqueuePlayerTurn(handle.db, game, {
      actor: "守烬人",
      turn: { actions: [{ kind: "wait" }] },
    });
    expect(await drain()).toBe(1);

    // 玩家回合的计划是客户端给的：没有 planning，落账之后照常进 finalizing。
    const view = await readJob(handle.db, game, job.jobId);
    expect(view).toMatchObject({ status: "succeeded", progress: { step: "finalizing" } });
  });

  it("一个回合的多句对话要原样穿过作业：拍平 payload 不能漏掉列表", async () => {
    const game = await freshGame("回合作业多句局");
    await takeControlOp(handle.db, game, "守烬人");

    const job = await enqueuePlayerTurn(handle.db, game, {
      actor: "守烬人",
      turn: {
        actions: [
          { kind: "wait" },
          { kind: "announce", message: "第一句。" },
          { kind: "announce", message: "第二句。" },
        ],
      },
    });
    const allowAll: DialogueJudge = async () => ({
      allowed: true,
      categories: [],
      reason: "测试放行",
    });
    expect(await drain(new WaitService(), allowAll)).toBe(1);

    // 作业 payload 是拍平的：`actions` 也要回到回合请求里，逐字段抄会漏掉它。
    const view = await readJob(handle.db, game, job.jobId);
    expect(view).toMatchObject({
      status: "succeeded",
      result: { ok: true, actions: ["announce", "announce", "wait"] },
    });
  });

  it("视图过期在执行时判失败，带机器可读的错误码", async () => {
    const game = await freshGame("回合作业视图局");
    const meta = await getGameMeta(handle.db, game);

    const job = await enqueueActorTurn(handle.db, game, {
      actor: "守烬人",
      expectedVersion: meta.version + 1,
    });
    expect(await drain()).toBe(1);

    const view = await readJob(handle.db, game, job.jobId);
    expect(view).toMatchObject({
      status: "failed",
      errorCode: "stale_view",
      result: null,
    });
    expect(view?.error).toContain("视图已过期");
    // 失败不计数：回合账还是空的。
    expect((await readRoundOp(handle.db, game)).round).toBeNull();
  });

  it("玩家动作也是作业：一个动作一个回合，计数同样 +1", async () => {
    const game = await freshGame("回合作业玩家局");
    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }
    await takeControlOp(handle.db, game, lead.actorName);

    const job = await enqueuePlayerTurn(handle.db, game, {
      actor: lead.actorName,
      turn: { actions: [{ kind: "wait" }] },
    });
    expect(await drain()).toBe(1);

    expect(await readJob(handle.db, game, job.jobId)).toMatchObject({
      status: "succeeded",
      result: { ok: true, actions: ["wait"], needsStage: false },
    });
    const after = (await readRoundOp(handle.db, game)).round;
    expect(after?.slots[0]?.acted).toBe(true);
  });

  it("舞台回合也走作业", async () => {
    const game = await freshGame("回合作业分层局");
    const stage = TEST_WORLD.stages[0];
    if (!stage) {
      throw new Error("测试世界没有舞台");
    }

    const stageJob = await enqueueStageTurn(handle.db, game, { stage: stage.name });
    expect(await drain(new EmptyPlanService("finish_stage_turn"))).toBe(1);
    expect(await readJob(handle.db, game, stageJob.jobId)).toMatchObject({
      status: "succeeded",
      result: { ok: true },
    });
  });

  it("空回合也走作业：按舞台拆，跑完在账上留空回合", async () => {
    const game = await freshGame("回合作业空回局");
    const { round } = await createRoundOp(handle.db, game);
    const names = round.slots.map((entry) => entry.actorName);
    const jobs = await enqueueEmptyTurn(handle.db, game, { actors: names });

    // 一个舞台一个作业，各占自己的舞台车道。
    expect(jobs.every((job) => job.kind === "turn.empty")).toBe(true);
    expect(new Set(jobs.map((job) => job.serializationKey)).size).toBe(jobs.length);
    let pending = jobs.length;
    while (pending > 0) {
      const ran = await drain();
      expect(ran).toBeGreaterThan(0);
      pending -= ran;
    }
    for (const job of jobs) {
      expect(await readJob(handle.db, game, job.jobId)).toMatchObject({
        status: "succeeded",
        result: { ok: true },
      });
    }
    const after = await readRoundOp(handle.db, game, round.id);
    expect(after.round?.slots.every((slot) => slot.empty)).toBe(true);
    await expect(enqueueEmptyTurn(handle.db, game, { actors: names })).rejects.toThrow(
      "已经走过当前回合顺位",
    );
  });

  it("空回合作业：外观变化通知到舞台时结果要求补舞台回合", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              statusEffects: [
                {
                  key: "drenched",
                  name: "淋湿",
                  content: "雨还没干。",
                  appearance: "靴口一圈深色。",
                  duration: 1,
                },
              ],
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "空回合舞台触发局",
      world,
    });
    const game = created.game.slug;
    const { round } = await createRoundOp(handle.db, game);
    const keeper = findActorByName(await getGameState(handle.db, game), "守烬人");
    const service = new VisibleStatusEffectAppearanceService();

    const [job] = await enqueueEmptyTurn(handle.db, game, { actors: ["守烬人"] });
    if (job === undefined) {
      throw new Error("没有入队空回合");
    }
    await drain(service);
    expect(await readJob(handle.db, game, job.jobId)).toMatchObject({
      status: "succeeded",
      result: {
        ok: true,
        actions: [],
        needsStage: true,
        stage: { id: keeper.stage.id, name: keeper.stage.name },
      },
    });

    // 效果已到期：第二次空回合没再通知舞台，明确给 false。
    await completeRoundOp(handle.db, game, round.id);
    await createRoundOp(handle.db, game);
    const [again] = await enqueueEmptyTurn(handle.db, game, { actors: ["守烬人"] });
    if (again === undefined) {
      throw new Error("没有入队空回合");
    }
    await drain(service);
    const second = await readJob(handle.db, game, again.jobId);
    expect(second).toMatchObject({ status: "succeeded", result: { ok: true, needsStage: false } });
    expect(second?.result?.stage).toBeUndefined();
  });

  it("空回合入队前校验回合顺位，执行时同样校验 expectedVersion", async () => {
    const game = await freshGame("回合作业空回合守卫局");
    await expect(enqueueEmptyTurn(handle.db, game, { actors: ["守烬人"] })).rejects.toThrow(
      "没有进行中的行动轮",
    );

    const { round } = await createRoundOp(handle.db, game);
    const lead = round.slots[0];
    if (!lead) {
      throw new Error("行动轮没有条目");
    }
    const meta = await getGameMeta(handle.db, game);
    const [job] = await enqueueEmptyTurn(handle.db, game, {
      actors: [lead.actorName],
      expectedVersion: meta.version + 1,
    });
    if (job === undefined) {
      throw new Error("没有入队空回合");
    }
    expect(await drain()).toBe(1);
    expect(await readJob(handle.db, game, job.jobId)).toMatchObject({
      status: "failed",
      errorCode: "stale_view",
      result: null,
    });
    const after = await readRoundOp(handle.db, game, round.id);
    expect(after.round?.slots.every((slot) => !slot.acted)).toBe(true);
  });

  it("world 占位作业：不调模型，只收轮与记账", async () => {
    const game = await freshGame("回合作业 world 占位局");
    const { round } = await createRoundOp(handle.db, game);
    const names = round.slots.map((entry) => entry.actorName);
    await emptyTurn(handle.db, game, { actors: names });

    const meta = await getGameMeta(handle.db, game);
    const job = await enqueueWorldTurn(handle.db, game, { expectedVersion: meta.version });
    expect(job).toMatchObject({
      kind: "turn.world",
      status: "pending",
      serializationKey: worldTurnSerializationKey(meta.id),
    });
    expect(await drain()).toBe(1);

    expect(await readJob(handle.db, game, job.jobId)).toMatchObject({
      status: "succeeded",
      progress: { step: "applying" },
      result: { ok: true },
    });
    const after = await readRoundOp(handle.db, game, round.id);
    expect(after.round?.status).toBe("completed");
  });

  it("作业只对本局可见", async () => {
    const game = await freshGame("回合作业归属局");
    const other = await freshGame("回合作业别人的局");
    const job = await enqueueActorTurn(handle.db, game, { actor: "守烬人" });
    expect(await readJob(handle.db, other, job.jobId)).toBeNull();
  });
});
