/**
 * 尸体任务：击杀后同步宣布、异步收尾，顺位快照不动。
 *
 * 这里用真实数据库，但把尸体外观与死亡计划的推理换成假服务；
 * 行动本身走玩家入口，尸体收尾走独立 `turn.corpse` 作业。
 */

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors, corpseTasks } from "../src/db/schema";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { DEATH_SENTENCE } from "../src/game/kernel/observation-text/death";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { listCorpseTasks } from "../src/game/persistence/corpse-tasks";
import { readRound } from "../src/game/round/read";
import { CORPSE_QUEUE, enqueueCorpseTasks } from "../src/game-ops/corpse-jobs";
import { declareDeaths, declareDeathsAfterAction } from "../src/game-ops/death-declare";
import { cancelJob, createJobRegistry, listJobs, readJob } from "../src/game-ops/jobs";
import { submitPlayerAction } from "../src/game-ops/play";
import { createRoundOp } from "../src/game-ops/round";
import { DEVELOPER_USER } from "../src/identity";
import { JobStore } from "../src/jobs/store";
import { JobWorker } from "../src/jobs/worker";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { BlockingService } from "./blocking-service";
import { settleAllDeaths } from "./death-report";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 只提交尸体外观与空死亡计划；calls 只数外观推理。 */
class DeathAppearanceService implements ChatCompletionService {
  calls = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolName = (request.tools ?? [])[0]?.function.name;
    if (toolName === "submit_condition") {
      const toolCalls = [
        {
          id: "conditions-1",
          type: "function" as const,
          function: {
            name: "submit_condition",
            arguments: JSON.stringify({
              condition: "仰面倒在石阶上。斗篷边缘烧焦。没有明显变形。",
            }),
          },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls },
        finishReason: "tool_calls",
        toolCalls,
      });
    }
    if (toolName === "drop_materials") {
      const toolCalls = [
        {
          id: "finish-1",
          type: "function" as const,
          function: { name: "finish_actor_death", arguments: JSON.stringify({}) },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls },
        finishReason: "tool_calls",
        toolCalls,
      });
    }
    this.calls += 1;
    const toolCalls = [
      {
        id: "appearance-1",
        type: "function" as const,
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({
            appearance: "他倒在石阶上，斗篷翻到一侧，手还按着地面的灰。",
          }),
        },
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

const CORPSE_RENDER = "他侧卧在灰里，斗篷盖住半张脸。";

/** 情景条件一直写不出来（不调工具），外观与掉落各自正常提交。 */
class FailingConditionService implements ChatCompletionService {
  /** 外观那一次收到的输入。 */
  appearanceInputs: string[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolName = (request.tools ?? [])[0]?.function.name;
    if (toolName === "submit_condition") {
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "写不出来。", toolCalls: [] },
        finishReason: "stop",
        toolCalls: [],
      });
    }
    const submit = (name: string, args: Record<string, unknown>) => {
      const toolCalls = [
        {
          id: name,
          type: "function" as const,
          function: { name, arguments: JSON.stringify(args) },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls },
        finishReason: "tool_calls",
        toolCalls,
      });
    };
    if (toolName === "drop_materials") {
      return submit("finish_actor_death", {});
    }
    this.appearanceInputs.push(request.inputMessage);
    return submit("submit_appearance", { appearance: CORPSE_RENDER });
  }
}

const CONDITION_TEXT = "仰面倒在石阶上，斗篷边缘烧焦。";

/** 情景条件写成，尸体外观推理失败：兜底应该用条件那段文字。 */
class FailingCorpseAppearanceService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolName = (request.tools ?? [])[0]?.function.name;
    if (toolName === "submit_condition") {
      const toolCalls = [
        {
          id: "conditions-1",
          type: "function" as const,
          function: {
            name: "submit_condition",
            arguments: JSON.stringify({ condition: CONDITION_TEXT }),
          },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls },
        finishReason: "tool_calls",
        toolCalls,
      });
    }
    if (toolName === "drop_materials") {
      const toolCalls = [
        {
          id: "finish-1",
          type: "function" as const,
          function: { name: "finish_actor_death", arguments: JSON.stringify({}) },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls },
        finishReason: "tool_calls",
        toolCalls,
      });
    }
    // 尸体外观那一步直接失败。
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "" },
      finishReason: "error",
      toolCalls: [],
    });
  }
}

const DROPPED = [{ key: "ash-bone", name: "灰烬骨片", look: "碎得只剩边角。", count: 1 }];

/** 条件、外观、死亡计划都正常提交；死亡计划固定交一件骨片。 */
class DroppingService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolName = (request.tools ?? [])[0]?.function.name;
    const calls =
      toolName === "submit_condition"
        ? [{ name: "submit_condition", args: { condition: "仰面倒在石阶上。" } }]
        : toolName === "drop_materials"
          ? [
              { name: "drop_materials", args: { items: DROPPED } },
              { name: "finish_actor_death", args: {} },
            ]
          : [
              {
                name: "submit_appearance",
                args: { appearance: "他倒在石阶上，斗篷翻到一侧。" },
              },
            ];
    const toolCalls = calls.map((call, index) => ({
      id: `${toolName ?? "call"}-${index}`,
      type: "function" as const,
      function: { name: call.name, arguments: JSON.stringify(call.args) },
    }));
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("corpse tasks", () => {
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

  it("击杀后同步登记并宣布死亡，尸体外观由独立作业收尾", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体任务测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await createRoundOp(handle.db, created.game.slug);
    const beforeOrder = await readRound(handle.db, created.game.id);
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 1 }).where(eq(actors.id, monk.id));

    const service = new DeathAppearanceService();
    await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: service, deathDispatch: "job" },
    );
    expect(service.calls).toBe(0);

    // 死亡宣布已经发生，但尸体外观/掉落还没跑。
    const declared = await getGameState(handle.db, created.game.slug);
    const deadMonk = declared.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(deadMonk?.hp).toBe(0);
    expect(service.calls).toBe(0);

    // 计划没有因为死亡被重排；死者的槽位仍在，只是 alive 变 false。
    const order = await readRound(handle.db, created.game.id);
    expect(order?.status).toBe("active");
    expect(order?.slots.find((slot) => slot.actorId === monk.id)?.alive).toBe(false);
    // 计划是快照：死亡只改读出的 alive，不动任何人的槽位。
    expect(order?.slots.map((slot) => slot.actorId)).toEqual(
      beforeOrder?.slots.map((slot) => slot.actorId),
    );

    const tasksBefore = await listCorpseTasks(handle.db, created.game.id);
    expect(tasksBefore).toHaveLength(1);
    expect(tasksBefore[0]).toMatchObject({
      actorId: monk.id,
      actorName: "提灯修士",
      triggerActorName: "守烬人",
      // 死亡挂在触发它的行动轮上：不记轮号。
      triggerRoundId: expect.any(String),
      // 宣布不写任务状态：它就是一行待收尾。
      status: "pending",
    });

    // 服务端在玩家动作结束后自动入队；不需要客户端再推死亡步骤。
    const jobs = await listJobs(handle.db, created.game.slug);
    expect(jobs.map((job) => job.kind)).toContain("turn.corpse");
    const worker = new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service, inferenceService: service }),
      }),
      { queues: [CORPSE_QUEUE] },
    );
    await worker.runOnce();

    const tasksAfter = await listCorpseTasks(handle.db, created.game.id);
    expect(tasksAfter[0]?.status).toBe("done");
    expect(service.calls).toBe(1);

    const after = await getGameState(handle.db, created.game.slug);
    const corpse = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.appearance.text).toContain("倒");
  });

  it("排队中撤销的收尾作业不挡住补跑入队", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "收尾作业撤销测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    await declareDeathsAfterAction(handle.db, created.game.id, null);
    const [job] = await enqueueCorpseTasks(handle.db, created.game.slug);
    if (job === undefined) {
      throw new Error("没有入队的收尾作业");
    }

    const canceled = await cancelJob(handle.db, created.game.slug, job.jobId);
    expect(canceled).toMatchObject({ ok: true, outcome: "canceled" });
    // 撤销的是排队：任务行还在，补跑能把它捡回来重新入队。
    expect(await listCorpseTasks(handle.db, created.game.id)).toMatchObject([
      { actorName: "提灯修士", status: "pending" },
    ]);
    const requeued = await enqueueCorpseTasks(handle.db, created.game.slug);
    expect(requeued).toHaveLength(1);
    expect(requeued[0]?.jobId).not.toBe(job.jobId);

    // 收尾队列是全局的：别把这条留给后面的用例。
    const again = requeued[0];
    if (again !== undefined) {
      await cancelJob(handle.db, created.game.slug, again.jobId);
    }
  });

  it("收尾作业执行中被取消：模型调用中断，任务落终态", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体收尾取消测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    await declareDeathsAfterAction(handle.db, created.game.id, null);
    const [job] = await enqueueCorpseTasks(handle.db, created.game.slug);
    if (job === undefined) {
      throw new Error("没有入队的收尾作业");
    }

    const service = new BlockingService();
    const worker = new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service, inferenceService: service }),
      }),
      { queues: [CORPSE_QUEUE], cancelPollIntervalMs: 10 },
    );
    const running = worker.runOnce();
    await service.isStarted;

    const requested = await cancelJob(handle.db, created.game.slug, job.jobId);
    expect(requested).toMatchObject({ ok: true, outcome: "requested" });
    expect(await running).toBe(1);

    const view = await readJob(handle.db, created.game.slug, job.jobId);
    expect(view).toMatchObject({ status: "canceled", errorCode: "job_canceled" });
    // 取消就是放弃这次收尾：任务落终态，不留一行没人推的待收尾。
    const [task] = await listCorpseTasks(handle.db, created.game.id);
    expect(task).toMatchObject({ status: "failed", error: "已取消" });
  });

  it("掉落写过之后再补跑，不再写一份", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "掉落幂等测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    const service = new DroppingService();
    const first = await settleAllDeaths(handle.db, created.game.slug, { service });
    expect(first.settlements[0]?.settlement.dropped).toEqual(["灰烬骨片"]);
    const [task] = await listCorpseTasks(handle.db, created.game.id);
    expect(task?.droppedAt).toEqual(expect.any(String));
    expect(task?.status).toBe("done");

    // 模拟「材料已写、标终态前中断」：任务退回待收尾，掉落标记留着。
    await handle.db
      .update(corpseTasks)
      .set({ status: "pending", finishedAt: null, error: null })
      .where(eq(corpseTasks.id, task?.id as string));

    const again = await settleAllDeaths(handle.db, created.game.slug, { service });
    expect(again.repaired).toEqual(["提灯修士"]);
    // 掉落那一步跳过了：本次没有产物，随身道具里也只有第一份。
    const [settled] = await listCorpseTasks(handle.db, created.game.id);
    expect(settled?.status).toBe("done");
    const corpse = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const rows = corpse?.droppedItems.filter((item) => item.name === "灰烬骨片") ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.count).toBe(1);
  });

  it("条件没写成时，尸体外观用引擎的死亡陈述兜底", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "条件兜底测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    // 直接把人打倒，只验收尾。
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    const service = new FailingConditionService();
    const settled = await settleAllDeaths(handle.db, created.game.slug, { service });

    const settlement = settled.settlements[0]?.settlement;
    expect(settlement?.conditionFailure).toBeDefined();
    expect(settlement?.corpseAppearanceFailure).toBeUndefined();
    // 兜底陈述进了外观输入，不再是空文本。
    expect(service.appearanceInputs).toHaveLength(1);
    expect(service.appearanceInputs[0]).toContain(DEATH_SENTENCE);
    expect(service.appearanceInputs[0]).not.toContain("无记录");

    const corpse = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.appearance.text).toBe(CORPSE_RENDER);
  });

  it("尸体外观推理失败时，用条件那段文字兜底", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观失败兜底测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    const settled = await settleAllDeaths(handle.db, created.game.slug, {
      service: new FailingCorpseAppearanceService(),
    });
    const settlement = settled.settlements[0]?.settlement;
    expect(settlement?.conditionFailure).toBeUndefined();
    expect(settlement?.corpseAppearanceFailure).toBeDefined();

    const corpse = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.appearance.text).toBe(CONDITION_TEXT);
  });

  it("没宣布的任务不收尾，复活之后的待收尾任务作废", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "复活作废测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    const trigger = { actorId: monk.id, actorName: monk.name, killed: [] };

    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    await declareDeathsAfterAction(handle.db, created.game.id, trigger);
    // 宣布之后只有一行待收尾；「已宣布」读的是 actor 上的标记。
    expect((await listCorpseTasks(handle.db, created.game.id)).map((t) => t.status)).toEqual([
      "pending",
    ]);
    expect(
      (await listCorpseTasks(handle.db, created.game.id, { announcedOnly: true })).map(
        (t) => t.actorName,
      ),
    ).toEqual(["提灯修士"]);

    // 复活：标记清掉，待收尾任务作废——尸体不在了，再收就是给活人写外观。
    await handle.db.update(actors).set({ hp: 5 }).where(eq(actors.id, monk.id));
    await declareDeathsAfterAction(handle.db, created.game.id, trigger);
    const tasks = await listCorpseTasks(handle.db, created.game.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ status: "failed", error: "已复活" });
    expect(await listCorpseTasks(handle.db, created.game.id, { announcedOnly: true })).toHaveLength(
      0,
    );
  });

  it("只宣布：不留没人会推的收尾任务", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无服务只宣布测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    const declaredOnly = (await declareDeaths(handle.db, created.game.slug, { openTasks: false }))
      .deaths;
    expect(declaredOnly.map((report) => report.actorName)).toEqual(["提灯修士"]);
    // 收尾没跑，不能记成做完；也不开任务行——没有执行者会来推它。
    expect(declaredOnly[0]?.settlement).toBeUndefined();
    expect(await listCorpseTasks(handle.db, created.game.id)).toEqual([]);
  });

  it("补跑捡回已宣布、还没收尾的尸体", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "补跑测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    // 宣布照做、任务行留下，收尾没跑（相当于进程断在宣布之后）。
    const declared = await declareDeathsAfterAction(handle.db, created.game.id, null);
    expect(declared.deaths.map((entry) => entry.report.actorName)).toEqual(["提灯修士"]);
    const [pending] = await listCorpseTasks(handle.db, created.game.id);
    expect(pending?.status).toBe("pending");

    const service = new DeathAppearanceService();
    const repaired = await settleAllDeaths(handle.db, created.game.slug, { service });
    expect(repaired.deaths).toEqual([]);
    expect(repaired.repaired).toEqual(["提灯修士"]);
    const tasks = await listCorpseTasks(handle.db, created.game.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.status).toBe("done");
  });
});
