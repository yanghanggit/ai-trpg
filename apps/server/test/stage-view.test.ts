import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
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
import { TEST_WORLD } from "./test-world";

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

  it("projects the stage with real names and exits", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台视图测试局",
      world: TEST_WORLD,
    });

    const gate = await getStageView(handle.db, created.game.slug, "灰烬门廊");
    expect(gate.viewer).toEqual({
      stageId: created.world.stages.find((stage) => stage.name === "灰烬门廊")?.id,
      name: "灰烬门廊",
    });
    expect(gate.stage.environment).toBe(
      created.world.stages.find((stage) => stage.name === "灰烬门廊")?.environment,
    );
    // 舞台看到的是真名，不做观察者遮罩。
    expect(gate.stage.actors.map((actor) => actor.name).sort()).toEqual(
      ["守烬人", "提灯修士"].sort(),
    );
    expect(gate.stage.actors.every((actor) => actor.appearance.length > 0)).toBe(true);
    expect(gate.stage.exits.map((exit) => [exit.name, exit.passage])).toEqual([
      ["断钟中殿", "open"],
    ]);
    expect(gate.stage.zones.map((zone) => zone.name)).toEqual(["门闩"]);
    expect(gate.stage.zones.every((zone) => zone.items.length === 0)).toBe(true);
    expect(gate.stage.gates).toEqual([
      expect.objectContaining({
        key: "latch",
        name: "门闩",
        passages: [expect.objectContaining({ name: "断钟中殿", passage: "open" })],
      }),
    ]);
    expect(gate.stage.gates.every((item) => item.items.length === 0)).toBe(true);

    const hall = await getStageView(handle.db, created.game.slug, "断钟中殿");
    expect(hall.stage.exits).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "灰烬门廊", passage: "open" })]),
    );

    // 还没有仲裁过：log 为空，不含 system prompt。
    expect(gate.log).toEqual([]);
  });

  it("logs the opening snapshot and only stage-owned memory kinds", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台视图日志测试局",
      world: TEST_WORLD,
    });
    const before = await getStageView(handle.db, created.game.slug, "灰烬门廊");
    const environment = "夜风卷起灰烬，石阶上结了一层白霜。";
    expect(environment).not.toBe(before.stage.environment);

    await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedStageService([environment]),
    );

    const after = await getStageView(handle.db, created.game.slug, "灰烬门廊");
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
      world: TEST_WORLD,
    });
    const hallEnvironment = created.world.stages.find(
      (stage) => stage.name === "断钟中殿",
    )?.environment;
    if (hallEnvironment === undefined) {
      throw new Error("缺少测试舞台");
    }

    // actor 移动会立刻写两侧 stage memory，早于任何一次 stage 仲裁。
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: "断钟中殿" });
    await releaseActorControl(handle.db, created.game.slug, "守烬人");

    const hall = await getStageView(handle.db, created.game.slug, "断钟中殿");
    expect(hall.log.map((entry) => entry.kind)).toEqual([
      "stage_opening_snapshot",
      "stage_observation",
    ]);
    expect(hall.log[0]?.content).toContain(hallEnvironment);
    expect(hall.log[1]?.eventKind).toBe("move_enter");

    // 起点舞台同样先落基线，再落离开事件。
    const gate = await getStageView(handle.db, created.game.slug, "灰烬门廊");
    expect(gate.log.map((entry) => entry.kind)).toEqual([
      "stage_opening_snapshot",
      "stage_observation",
    ]);
    expect(gate.log[1]?.eventKind).toBe("move_leave");
  });
});
