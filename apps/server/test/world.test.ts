import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { buildNotifyStageTool } from "../src/game/actions/world/notify-stage";
import {
  DEFAULT_STAGE_MAX_ITERATIONS,
  DEFAULT_WORLD_MAX_ITERATIONS,
} from "../src/game/agents/loop-defaults";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { applyWorldPlan } from "../src/game/agents/world-turn/arbitrate";
import { worldTurnContext } from "../src/game/agents/world-turn/context";
import { buildWorldTurnInput } from "../src/game/agents/world-turn/prompt";
import {
  buildFinishWorldTurnTool,
  buildWorldLookStageTool,
  describeStageForWorld,
} from "../src/game/agents/world-turn/tools";
import { runWorldTurn } from "../src/game/agents/world-turn/turn";
import { getGameState } from "../src/game/game-state";
import { stageSeqOf } from "../src/game/kernel/addressing/refs";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { getGameMemories } from "../src/game/memory/store";
import { listGameMessages } from "../src/game/persistence/game-messages";
import { declareDeaths } from "../src/game-ops/death-declare";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { declaredNames } from "./death-report";
import { createGameWithoutActorControls } from "./engine-game";
import { TEST_WORLD, worldWithDefaultPlayerActor } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function stageSeqIn(
  state: Awaited<ReturnType<typeof getGameState>>,
  name: string,
): ReturnType<typeof stageSeqOf> {
  const stage = state.world.stages.find((stage) => stage.name === name);
  if (!stage) {
    throw new Error(`缺少舞台: ${name}`);
  }
  return stageSeqOf(stage.seq);
}

function call(name: string, args: Record<string, unknown> = {}): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

class ScriptedService implements ChatCompletionService {
  private readonly toolCalls: ToolCall[];

  constructor(toolCalls: ToolCall[]) {
    this.toolCalls = toolCalls;
  }

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls: this.toolCalls },
      finishReason: "tool_calls",
      toolCalls: this.toolCalls,
    });
  }
}

/** 按迭代返回不同工具调用；空数组表示这一次直接 stop。 */
class ScriptedRoundsService implements ChatCompletionService {
  private iteration = 0;

  constructor(private readonly iterations: ToolCall[][]) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = this.iterations[this.iteration] ?? [];
    this.iteration += 1;
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
      toolCalls,
    });
  }
}

describe("turn iteration budgets", () => {
  it("按任务提示正常规划时，定位、通知与终结能装进预算", () => {
    // 最坏情况：world 定位、通知、终结各占一次迭代，加纠偏上限
    expect(DEFAULT_WORLD_MAX_ITERATIONS).toBe(5);
    // 最坏情况：stage 通知、环境、区域、通路、通道、终结各占一次迭代，加纠偏上限
    expect(DEFAULT_STAGE_MAX_ITERATIONS).toBe(8);
  });
});

describe.skipIf(!testDatabaseUrl)("world agent", () => {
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

  it("任务提示词里的工具名取自工具定义，没有 notify_stage 的世界不提下发", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界提示词测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const lookStageTool = buildWorldLookStageTool(state);
    const notifyStageTool = buildNotifyStageTool(
      state.world.stages.map((stage) => stageSeqOf(stage.seq)),
    );
    const lookStage = lookStageTool.function.name;
    const notifyStage = notifyStageTool.function.name;
    const finishTurn = buildFinishWorldTurnTool().function.name;

    const prompt = buildWorldTurnInput(worldTurnContext(state));
    for (const name of [lookStage, notifyStage, finishTurn]) {
      expect(prompt).toContain(name);
    }
    // 舞台按序号指认；提示词给出序号与名字。
    for (const stage of state.world.stages) {
      expect(prompt).toContain(`${stage.name}（舞台序号 ${stage.seq}）`);
    }
    expect(
      (lookStageTool.function.parameters.properties as Record<string, unknown>).stageSeq,
    ).toMatchObject({ type: "integer", enum: state.world.stages.map((stage) => stage.seq) });
    expect(lookStageTool.function.parameters.properties).not.toHaveProperty("stageName");
    expect(
      (notifyStageTool.function.parameters.properties as Record<string, unknown>).stageSeq,
    ).toMatchObject({ type: "integer", enum: state.world.stages.map((stage) => stage.seq) });
    expect(describeStageForWorld(state, stageSeqIn(state, "灰烬门廊"))).toContain("灰烬门廊");
    expect(describeStageForWorld(state, stageSeqOf(999))).toContain("舞台序号 999");

    // 能力闸门：世界没有这个动作时，工具表里没有它，提示词里也不能有。
    const cannotNotify = buildWorldTurnInput(
      worldTurnContext({
        ...state,
        world: { ...state.world, actions: state.world.actions.filter((a) => a !== "notify_stage") },
      }),
    );
    expect(cannotNotify).not.toContain(notifyStage);
    expect(cannotNotify).toContain("本世界不能向舞台下发通知");
  });

  it("lets a stage notify the world without changing environment", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界通知测试局",
      world: TEST_WORLD,
    });
    const notification = "守烬人把钥匙插进了灰烬门廊的锁孔，锁芯有转动声。";
    const result = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("notify_world", { content: notification }),
        call("finish_stage_turn", {}),
      ]),
    );

    expect(result.ok).toBe(true);
    expect(result.plan).toEqual({ actions: [{ kind: "notify_world", notification }] });
    expect(result.state.world.stages.find((stage) => stage.name === "灰烬门廊")?.environment).toBe(
      "风从破窗灌入，灰烬像雪一样落在石阶上。",
    );

    const memories = await getGameMemories(handle.db, created.game.id);
    const world = memories.find((memory) => memory.ownerType === "world");
    expect(world?.messages.some((message) => message.content.includes(notification))).toBe(true);
  });

  it("notifies stages without changing game lifecycle", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界裁决测试局",
      world: TEST_WORLD,
    });
    const notification = "守烬人把钥匙插进了灰烬门廊的锁孔，锁芯有转动声。";
    await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("notify_world", { content: notification }),
        call("finish_stage_turn", {}),
      ]),
    );

    const directive = "灰烬门廊的门已经打开，外面的风进入了门厅。";
    const before = await getGameState(handle.db, created.game.slug);
    const gateSeq = stageSeqIn(before, "灰烬门廊");
    const result = await runWorldTurn(
      handle.db,
      created.game.slug,
      new ScriptedService([
        call("notify_stage", { stageSeq: gateSeq, content: directive }),
        call("finish_world_turn", {}),
      ]),
    );

    expect(result.ok).toBe(true);
    expect(result.state.game.status).toBe("active");
    expect(result.state.game.version).toBeGreaterThan(created.game.version);
    const messages = await listGameMessages(handle.db, created.game.id);
    expect(messages.some((message) => message.kind === "game_completed")).toBe(false);

    const memories = await getGameMemories(handle.db, created.game.id);
    const gate = memories.find((memory) => memory.name === "灰烬门廊");
    expect(gate?.messages.some((message) => message.content.includes(directive))).toBe(true);
  });

  it("treats an explicitly empty world plan as a no-op", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界空计划测试局",
      world: TEST_WORLD,
    });
    const before = await getGameState(handle.db, created.game.slug);

    // 明确提交空计划 = 本回合没有世界级变更；不写拒绝记忆，也不递增版本。
    const result = await runWorldTurn(
      handle.db,
      created.game.slug,
      new ScriptedService([call("finish_world_turn", {})]),
    );

    expect(result.ok).toBe(true);
    expect(result.loopSuccess).toBe(true);
    expect(result.plan).toEqual({ actions: [] });

    const after = await getGameState(handle.db, created.game.slug);
    expect(after.game.version).toBe(before.game.version);
    expect(after.game.status).toBe("active");
    expect(after.messages).toEqual(before.messages);

    const memories = await getGameMemories(handle.db, created.game.id);
    const world = memories.find((memory) => memory.ownerType === "world");
    expect(
      world?.messages.some((message) => message.content.includes("没有产生有效世界计划")),
    ).toBe(false);
  });

  it("records a missing world plan as plan_failed", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界无计划测试局",
      world: TEST_WORLD,
    });

    expect(await applyWorldPlan(handle.db, created.game.id, null, true)).toBe(false);
    expect((await getGameState(handle.db, created.game.slug)).game.turnClock).toBe(0);
    const memories = await getGameMemories(handle.db, created.game.id);
    const world = memories.find((memory) => memory.ownerType === "world");
    const last = world?.messages.at(-1);
    expect(last?.metadata).toMatchObject({ kind: MEMORY_KINDS.planFailed });
    expect(last?.content).toContain("没有产生有效世界计划");
  });

  it("lets a world directive name an actor", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界下推名字测试局",
      world: TEST_WORLD,
    });

    const before = await getGameState(handle.db, created.game.slug);
    const result = await runWorldTurn(
      handle.db,
      created.game.slug,
      new ScriptedService([
        call("notify_stage", {
          stageSeq: stageSeqIn(before, "灰烬门廊"),
          content: "守烬人把门打开了。",
        }),
        call("finish_world_turn", {}),
      ]),
    );
    expect(result.ok).toBe(true);

    // stage 与 world 一样对名字全知：裁决里的角色名照原样写进 stage memory。
    const memories = await getGameMemories(handle.db, created.game.id);
    const gate = memories.find((memory) => memory.name === "灰烬门廊");
    expect(gate?.messages.some((message) => message.content.includes("守烬人把门打开了。"))).toBe(
      true,
    );
  });

  it("同一舞台同轮只落最后一条下发", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界重复下发测试局",
      world: TEST_WORLD,
    });

    const before = await getGameState(handle.db, created.game.slug);
    const gateSeq = stageSeqIn(before, "灰烬门廊");
    const result = await runWorldTurn(
      handle.db,
      created.game.slug,
      new ScriptedService([
        call("notify_stage", { stageSeq: gateSeq, content: "第一条裁决。" }),
        call("notify_stage", { stageSeq: gateSeq, content: "第二条裁决。" }),
        call("finish_world_turn", {}),
      ]),
    );

    expect(result.ok).toBe(true);
    expect(result.plan).toEqual({
      actions: [{ kind: "notify_stage", stageSeq: gateSeq, content: "第二条裁决。" }],
    });
    const memories = await getGameMemories(handle.db, created.game.id);
    const gate = memories.find((memory) => memory.name === "灰烬门廊");
    const directives =
      gate?.messages.filter(
        (message) =>
          (message.metadata as { kind?: string } | undefined)?.kind === MEMORY_KINDS.worldDirective,
      ) ?? [];
    expect(directives).toHaveLength(1);
    expect(directives[0]?.content).toContain("第二条裁决。");
  });

  it("角色死亡只宣布，不改变生命周期", async () => {
    const world = worldWithDefaultPlayerActor(TEST_WORLD, "提灯修士", (actor) => ({
      ...actor,
      hp: 0,
    }));
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "角色死亡不改生命周期测试局",
      world,
    });

    const settlements = (await declareDeaths(handle.db, created.game.slug)).deaths;
    expect(declaredNames(settlements)).toEqual(["提灯修士"]);

    const afterDeath = await getGameState(handle.db, created.game.slug);
    expect(afterDeath.game.status).toBe("active");
    const messages = await listGameMessages(handle.db, created.game.id);
    expect(messages.some((message) => message.kind === "game_completed")).toBe(false);
  });

  it("end_game 不再是 world 工具：调用被拒，整局保持 active", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界无结束能力测试局",
      world: TEST_WORLD,
    });

    const result = await runWorldTurn(
      handle.db,
      created.game.slug,
      new ScriptedService([
        call("end_game", { outcome: "escaped", message: "门在身后合上了。" }),
        call("finish_world_turn", {}),
      ]),
    );

    expect(result.loopSuccess).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.plan).toEqual({ actions: [] });
    expect(result.state.game.status).toBe("active");
    const messages = await listGameMessages(handle.db, created.game.id);
    expect(messages.some((message) => message.kind === "game_completed")).toBe(false);
  });

  it("fits multiple stage notifications in one turn", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界多通知测试局",
      world: TEST_WORLD,
    });
    const before = await getGameState(handle.db, created.game.slug);
    const result = await runWorldTurn(
      handle.db,
      created.game.slug,
      new ScriptedService([
        call("notify_stage", {
          stageSeq: stageSeqIn(before, "灰烬门廊"),
          content: "门廊的灯灭了。",
        }),
        call("notify_stage", {
          stageSeq: stageSeqIn(before, "断钟中殿"),
          content: "中殿的钟裂开了。",
        }),
        call("finish_world_turn", {}),
      ]),
    );

    expect(result.ok).toBe(true);
    expect(result.plan?.actions).toHaveLength(2);
    expect(result.state.game.status).toBe("active");
  });

  it("迭代耗尽时仍落账已暂存的通知", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "世界迭代耗尽测试局",
      world: TEST_WORLD,
    });
    const directive = "门廊的灯灭了。";
    const before = await getGameState(handle.db, created.game.slug);
    const gateSeq = stageSeqIn(before, "灰烬门廊");

    // 写一个通知后模型不再调终止工具：纠偏到上限后 loop 以失败结束。
    const result = await runWorldTurn(
      handle.db,
      created.game.slug,
      new ScriptedRoundsService([
        [call("notify_stage", { stageSeq: gateSeq, content: directive })],
        [],
        [],
        [],
      ]),
    );

    expect(result.loopSuccess).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.plan?.actions.map((action) => action.kind)).toEqual(["notify_stage"]);
    expect(result.state.game.status).toBe("active");

    const memories = await getGameMemories(handle.db, created.game.id);
    const gate = memories.find((memory) => memory.name === "灰烬门廊");
    expect(gate?.messages.some((message) => message.content.includes(directive))).toBe(true);
  });
});
