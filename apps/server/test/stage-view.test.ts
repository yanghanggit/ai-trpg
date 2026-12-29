import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { getStageView } from "../src/game/client-view/stage";
import { createGame } from "../src/game/create-game";
import { releaseActorControl, takeActorControl } from "../src/game/persistence/actor-controls";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { playerTurn } from "./player-turn";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function submitEnvironment(environment: string): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name: "submit_environment", arguments: JSON.stringify({ environment }) },
  };
}

function submitStagePlan(): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name: "finish_stage_turn", arguments: "{}" },
  };
}

class ScriptedStageService implements ChatCompletionService {
  constructor(private readonly environments: string[]) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const environment = this.environments.shift();
    if (environment === undefined) {
      throw new Error("脚本化 stage 环境已耗尽");
    }
    const toolCalls = [submitEnvironment(environment), submitStagePlan()];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** stage 投影不复用 actor 的日志白名单；名字与出边按舞台自己的可见性给。 */
describe.skipIf(!testDatabaseUrl)("stage view", () => {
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

  it("projects the stage with real names and sealed exits", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台视图测试局",
      world: BELL_MONASTERY_WORLD,
    });

    const graveyard = await getStageView(handle.db, created.game.slug, "墓园");
    expect(graveyard.viewer).toEqual({
      stageId: created.world.stages.find((stage) => stage.name === "墓园")?.id,
      name: "墓园",
    });
    expect(graveyard.stage.environment).toBe(
      created.world.stages.find((stage) => stage.name === "墓园")?.environment,
    );
    // 舞台看到的是真名，不做观察者遮罩。
    expect(graveyard.stage.actors.map((actor) => actor.name).sort()).toEqual(
      ["小狗“煤渣”", "奥德里克", "小鼠“坏运气”"].sort(),
    );
    expect(graveyard.stage.actors.every((actor) => actor.appearance.length > 0)).toBe(true);
    expect(graveyard.stage.actors.find((actor) => actor.name === "奥德里克")?.appearance).toContain(
      "铁锹",
    );
    expect(graveyard.stage.exits.map((exit) => [exit.name, exit.passage]).sort()).toEqual([
      ["地窖", "open"],
      ["焚尸房", "open"],
      ["铁闸门", "open"],
    ]);
    // 舞台自己的投影没有观察者：通路上的名字照直写；普通出口只靠通路与 situation。
    expect(graveyard.stage.zones).toEqual([]);
    expect(graveyard.stage.gates).toEqual([
      expect.objectContaining({
        key: "north-gate",
        name: "北侧门洞",
        situation: "铁闸门上缠着三圈铁链，锁孔里塞着蜡。",
        passages: [expect.objectContaining({ name: "铁闸门", passage: "open" })],
      }),
      expect.objectContaining({
        key: "west-stairs",
        name: "西侧石阶",
        situation: "阶面结着湿泥，尽头没入黑暗。",
        passages: [expect.objectContaining({ name: "地窖", passage: "open" })],
      }),
      expect.objectContaining({
        key: "crematorium-door",
        name: "东侧木门",
        situation: "门板被烟熏黑，门缝里飘出焦糊味。",
        passages: [expect.objectContaining({ name: "焚尸房", passage: "open" })],
      }),
      // 坑沿只上不下：那个方向不存在，通路上就没有联通。
      expect.objectContaining({
        key: "pit-edge",
        name: "坑沿",
        situation: "坑沿上搁着一口只压着薄土的棺材；坡能爬上来，却下不去。",
        passages: [],
      }),
    ]);
    expect(graveyard.stage.gates.every((item) => item.items.length === 0)).toBe(true);

    // 铁闸门通往山道的边是 sealed：stage 自己就是开门的写入方，所以它要看到通行状态。
    const gate = await getStageView(handle.db, created.game.slug, "铁闸门");
    expect(gate.stage.exits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "墓园", passage: "open" }),
        expect.objectContaining({ name: "山道", passage: "sealed" }),
      ]),
    );
    // 需要 fit 指认的锁孔才挂布景。
    expect(gate.stage.gates[0]?.items.find((item) => item.kind === "scenery")).toMatchObject({
      name: "锁孔",
      kind: "scenery",
      kindLabel: "布景",
      look: "铁闸门上的锁孔。",
      reads: [],
    });

    // 还没有仲裁过：log 为空，不含 system prompt。
    expect(graveyard.log).toEqual([]);
  });

  it("logs the opening snapshot and only stage-owned memory kinds", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台视图日志测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const before = await getStageView(handle.db, created.game.slug, "墓园");
    const environment = "石灰被夜露打湿，枯草伏倒；北侧铁链上结了一层白霜。";
    expect(environment).not.toBe(before.stage.environment);

    await runStageTurn(
      handle.db,
      created.game.slug,
      "墓园",
      new ScriptedStageService([environment]),
    );

    const after = await getStageView(handle.db, created.game.slug, "墓园");
    expect(after.log.map((entry) => entry.kind)).toEqual([
      "stage_opening_snapshot",
      "stage_observation",
    ]);
    expect(after.log[0]?.content).toContain("# 本局开局舞台");
    expect(after.log[0]?.content).toContain(before.stage.environment);
    expect(after.log[1]?.eventKind).toBe("environment_change");
    expect(after.log[1]?.content).toContain(environment);
    // 日志只收 stage memory 自己的类别：actor 的私有观察、反馈与识名都不能混进来。
    expect(new Set(after.log.map((entry) => entry.kind))).toEqual(
      new Set(["stage_opening_snapshot", "stage_observation"]),
    );
  });

  it("writes the baseline before the first stage event, even without arbitration", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台基线先于事件测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const cellarEnvironment = created.world.stages.find(
      (stage) => stage.name === "地窖",
    )?.environment;
    if (cellarEnvironment === undefined) {
      throw new Error("缺少地窖");
    }

    // actor 移动会立刻写两侧 stage memory，早于任何一次 stage 仲裁。
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    await playerTurn(handle.db, created.game.slug, "奥德里克", { kind: "move", to: "地窖" });
    await releaseActorControl(handle.db, created.game.slug, "奥德里克");

    const cellar = await getStageView(handle.db, created.game.slug, "地窖");
    expect(cellar.log.map((entry) => entry.kind)).toEqual([
      "stage_opening_snapshot",
      "stage_observation",
    ]);
    expect(cellar.log[0]?.content).toContain(cellarEnvironment);
    expect(cellar.log[1]?.eventKind).toBe("move_enter");

    // 起点舞台同样先落基线，再落离开事件。
    const graveyard = await getStageView(handle.db, created.game.slug, "墓园");
    expect(graveyard.log.map((entry) => entry.kind)).toEqual([
      "stage_opening_snapshot",
      "stage_observation",
    ]);
    expect(graveyard.log[1]?.eventKind).toBe("move_leave");
  });
});
