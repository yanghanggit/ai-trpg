import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { applyStagePlan, validateStagePlan } from "../src/game/agents/stage-turn/arbitrate";
import { passageNotesOf } from "../src/game/agents/stage-turn/context";
import { buildStageTurnInput } from "../src/game/agents/stage-turn/prompt";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { createGame } from "../src/game/create-game";
import { collectGameIdentityEntries } from "../src/game/entity-identity/game";
import { getGameState } from "../src/game/game-state";
import { stageSeqOf } from "../src/game/kernel/addressing/refs";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { describeStageGates } from "../src/game/stage-state/gates";
import { adjacentStageNames } from "../src/game/stage-state/neighbors";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function call(name: string, args: Record<string, unknown> = {}): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

class ScriptedService implements ChatCompletionService {
  private pending: ToolCall[];

  constructor(toolCalls: ToolCall[]) {
    this.pending = [...toolCalls];
  }

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    // 每次只返回一步，未用完的调用留到下一次迭代；脚本耗尽后返回空调用结束 loop。
    const toolCalls = this.pending.splice(0, 1);
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
      toolCalls,
    });
  }
}

/** 记录本回合暴露的工具名，然后提交一个空计划（用于观察能力过滤）。 */
class ToolCaptureService implements ChatCompletionService {
  tools: string[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    const toolCalls = [call("finish_stage_turn", {})];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

const START = "灰烬门廊";
const GATE = "断钟中殿";
const GATE_STAGE_KEY = "nave";
const PATH = "外路";

describe("stage passage notes", () => {
  it("adds a passage note to a gate only when the stage passes the map", () => {
    const gates = [
      {
        id: "gate-1",
        seq: 1,
        key: "latch",
        name: "门闩",
        situation: "门闩上挂着断绳。",
        items: [],
      },
      {
        id: "gate-2",
        seq: 2,
        key: "lamp",
        name: "长明灯",
        items: [],
      },
    ];
    const notes = new Map([["latch", [{ targetName: "断钟中殿", passage: "sealed" as const }]]]);
    expect(describeStageGates(gates, notes)).toContain(
      "- 门闩（key：latch）（通道：断钟中殿，未开启）\n  现状：门闩上挂着断绳。",
    );
    expect(describeStageGates(gates)).not.toContain("通道");
  });

  it("maps each traversable direction to its local gate", () => {
    const passages = [
      {
        id: "passage-1",
        fromStageId: "gate",
        toStageId: "nave",
        fromGateKey: "latch",
        toGateKey: "arch",
        forward: "sealed" as const,
        backward: "open" as const,
      },
    ];
    const stages = [
      { id: "gate", name: "灰烬门廊", seq: 1 },
      { id: "nave", name: "断钟中殿", seq: 2 },
    ];
    expect([...passageNotesOf(passages, stages, "gate")]).toEqual([
      ["latch", [{ targetName: "断钟中殿", passage: "sealed", stageSeq: 2 }]],
    ]);
    expect([...passageNotesOf(passages, stages, "nave")]).toEqual([
      ["arch", [{ targetName: "灰烬门廊", passage: "open", stageSeq: 1 }]],
    ]);
  });

  it("lets one gate face more than one passage", () => {
    const passages = [
      {
        id: "passage-1",
        fromStageId: "gate",
        toStageId: "nave",
        fromGateKey: "latch",
        toGateKey: "arch",
        forward: "open" as const,
        backward: "open" as const,
      },
      {
        id: "passage-2",
        fromStageId: "gate",
        toStageId: "vault",
        fromGateKey: "latch",
        toGateKey: "vault-door",
        forward: "sealed" as const,
        backward: "none" as const,
      },
    ];
    const stages = [
      { id: "gate", name: "灰烬门廊", seq: 1 },
      { id: "nave", name: "断钟中殿", seq: 2 },
      { id: "vault", name: "封着的后室", seq: 3 },
    ];
    const notes = passageNotesOf(passages, stages, "gate");
    expect(notes.get("latch")?.map((note) => note.targetName)).toEqual(["断钟中殿", "封着的后室"]);
    expect(
      describeStageGates(
        [
          {
            id: "gate-1",
            seq: 1,
            key: "latch",
            name: "门闩",
            items: [],
          },
        ],
        notes,
      ),
    ).toContain("（通道：断钟中殿（舞台序号 2），已开启；封着的后室（舞台序号 3），未开启）");
  });
});

describe.skipIf(!testDatabaseUrl)("stage passage", () => {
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

  const PASSAGE_WORLD = {
    ...TEST_WORLD,
    stages: [
      ...TEST_WORLD.stages.map((stage) =>
        stage.key === "nave"
          ? {
              ...stage,
              actions: ["submit_environment", "open_passage", "update_gate"] as const,
              gates: [{ key: "lock", name: "北侧闸门" }],
            }
          : stage,
      ),
      {
        key: "path",
        name: PATH,
        profile: "一条只通向外面的测试通路。",
        environment: "窄道沿岩壁向外延伸，风从尽头灌进来。",
        actions: ["submit_environment" as const, "notify_world" as const],
        gates: [{ key: "gate-back", name: "门背面" }],
      },
    ],
    passages: [
      ...TEST_WORLD.passages.map((passage) =>
        passage.from === "gate" && passage.to === "nave" ? { ...passage, toGate: "lock" } : passage,
      ),
      {
        from: "nave",
        to: "path",
        fromGate: "lock",
        toGate: "gate-back",
        forward: "sealed" as const,
        backward: "none" as const,
      },
    ],
  };

  const createPassageGame = async (name: string) =>
    createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: PASSAGE_WORLD,
    });

  const stageIdOf = (state: Awaited<ReturnType<typeof getGameState>>, name: string) => {
    const stage = state.world.stages.find((candidate) => candidate.name === name);
    if (!stage) {
      throw new Error(`缺少舞台: ${name}`);
    }
    return stage.id;
  };

  const stageSeqOfName = (state: Awaited<ReturnType<typeof getGameState>>, name: string) => {
    const stage = state.world.stages.find((candidate) => candidate.name === name);
    if (!stage) {
      throw new Error(`缺少舞台: ${name}`);
    }
    return stageSeqOf(stage.seq);
  };

  const passageBetween = (
    state: Awaited<ReturnType<typeof getGameState>>,
    from: string,
    to: string,
  ) => {
    const connection = state.world.connections.find(
      (candidate) =>
        candidate.fromStageId === stageIdOf(state, from) &&
        candidate.toStageId === stageIdOf(state, to),
    );
    return connection?.passage;
  };

  it("keeps the path sealed and unreachable until the gate opens it", async () => {
    const created = await createPassageGame("通道封锁测试局");
    const state = await getGameState(handle.db, created.game.slug);

    expect(passageBetween(state, GATE, PATH)).toBe("sealed");
    expect(adjacentStageNames(state, stageIdOf(state, GATE))).toEqual([START]);
    expect(adjacentStageNames(state, stageIdOf(state, PATH))).toEqual([]);

    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: GATE });
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: PATH }),
    ).rejects.toThrow(/通道/);
  });

  it("opens the passage from the gate stage without notifying the world", async () => {
    const created = await createPassageGame("开门测试局");
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: GATE });
    const beforeOpen = await getGameState(handle.db, created.game.slug);
    const pathSeq = stageSeqOfName(beforeOpen, PATH);
    const gateStage = beforeOpen.world.stages.find((stage) => stage.name === GATE);
    if (!gateStage) {
      throw new Error(`缺少舞台: ${GATE}`);
    }
    const prompt = buildStageTurnInput(beforeOpen, gateStage);
    expect(prompt).toContain(`舞台序号 ${pathSeq}（${PATH}）`);
    expect(prompt).toContain("开通道填对面舞台序号");

    const result = await runStageTurn(
      handle.db,
      created.game.slug,
      GATE,
      new ScriptedService([
        call("open_passage", { targetStageSeq: pathSeq }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(result.ok).toBe(true);
    expect(result.plan).toEqual({ actions: [{ kind: "open_passage", targetStageSeq: pathSeq }] });

    const state = await getGameState(handle.db, created.game.slug);
    expect(passageBetween(state, GATE, PATH)).toBe("open");
    expect(adjacentStageNames(state, stageIdOf(state, GATE))).toContain(PATH);
    // 连通性变化是舞台级事件，不写 world memory。
    expect(state.messages.some((message) => message.kind === "passage_change")).toBe(true);

    const memories = await getGameMemories(handle.db, created.game.id);
    const gateMemory = memories.find((memory) => memory.name === GATE);
    expect(
      gateMemory?.messages.some((message) =>
        message.content.includes(`${GATE}通往${PATH}的通道开启了`),
      ),
    ).toBe(true);
    // 通路有名字时，事件把本端通路名一起写下来。
    expect(gateMemory?.messages.some((message) => message.content.includes("（北侧闸门）"))).toBe(
      true,
    );
    const worldMemory = memories.find((memory) => memory.ownerType === "world");
    expect(
      worldMemory?.messages.some((message) => message.content.includes("来自舞台的通知")),
    ).toBe(false);

    // 单向：走出去之后回不来。
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: PATH });
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: GATE }),
    ).rejects.toThrow(/通道/);
    const moved = await getGameState(handle.db, created.game.slug);
    expect(moved.world.stages.find((stage) => stage.name === PATH)?.actors).toHaveLength(1);
  });

  it("lets only the path stage report to the world", async () => {
    const created = await createPassageGame("逃出测试局");
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: GATE });
    const pathSeq = stageSeqOfName(await getGameState(handle.db, created.game.slug), PATH);
    await runStageTurn(
      handle.db,
      created.game.slug,
      GATE,
      new ScriptedService([
        call("open_passage", { targetStageSeq: pathSeq }),
        call("finish_stage_turn", {}),
      ]),
    );
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: PATH });

    // 闸口舞台没有 notify_world，工具清单里没有它。
    const gateTools = new ToolCaptureService();
    await runStageTurn(handle.db, created.game.slug, GATE, gateTools);
    expect(gateTools.tools).toContain("submit_environment");
    // 终结工具常驻：它不是舞台能力，不随 stages.actions 变化。
    expect(gateTools.tools).toContain("finish_stage_turn");
    expect(gateTools.tools).not.toContain("notify_world");
    expect(gateTools.tools).not.toContain("open_passage"); // 边已打开，没有候选

    const notification = "一个人从门后走出来，正沿外路往远处去。";
    const reported = await runStageTurn(
      handle.db,
      created.game.slug,
      PATH,
      new ScriptedService([
        call("notify_world", { content: notification }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(reported.plan).toEqual({ actions: [{ kind: "notify_world", notification }] });
    expect(reported.ok).toBe(true);

    const memories = await getGameMemories(handle.db, created.game.id);
    const worldMemory = memories.find((memory) => memory.ownerType === "world");
    expect(worldMemory?.messages.some((message) => message.content.includes(notification))).toBe(
      true,
    );

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.status).toBe("active");
  });

  it("updates gate situation without touching frozen name, items or topology", async () => {
    const created = await createPassageGame("通路现状更新测试局");
    const before = await getGameState(handle.db, created.game.slug);
    const gateStage = before.world.stages.find((stage) => stage.name === GATE);
    const gateBefore = gateStage?.gates.find((gate) => gate.key === "lock");
    if (!gateStage || !gateBefore) {
      throw new Error("缺少闸口通路");
    }
    const result = await runStageTurn(
      handle.db,
      created.game.slug,
      GATE,
      new ScriptedService([
        call("update_gate", {
          targetGateKey: "lock",
          situation: "铁链松脱，锁孔里的干蜡裂开了。",
        }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(result.ok).toBe(true);
    const after = await getGameState(handle.db, created.game.slug);
    const updated = after.world.stages
      .find((stage) => stage.name === GATE)
      ?.gates.find((gate) => gate.key === "lock");
    expect(updated?.name).toBe(gateBefore.name);
    expect(updated?.situation).toBe("铁链松脱，锁孔里的干蜡裂开了。");
    expect(updated?.items).toEqual(gateBefore.items);
    const gateEntries = await collectGameIdentityEntries(handle.db, created.game.id);
    expect(
      gateEntries.find((entry) => entry.kind === "gate" && entry.key === `${GATE_STAGE_KEY}/lock`)
        ?.name,
    ).toBe(gateBefore.name);
    expect(after.messages.some((message) => message.kind === "gate_change")).toBe(true);
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === GATE,
    );
    expect(memory?.messages.at(-1)?.content).toContain("通路发生了变化");
  });

  it("rejects update_gate when the stage lacks the ability", async () => {
    const created = await createPassageGame("通路更新能力拒绝局");
    const state = await getGameState(handle.db, created.game.slug);
    const startStage = state.world.stages.find((stage) => stage.name === START);
    if (!startStage) {
      throw new Error("缺少起点舞台");
    }
    const rejected = await validateStagePlan(
      handle.db,
      state.game.id,
      startStage.id,
      {
        actions: [{ kind: "update_gate", targetGateKey: "latch", situation: "门裂开了。" }],
      },
      true,
    );
    expect(rejected.ok).toBe(false);
    expect(rejected.rejection).toContain("通路更新被拒绝");
  });

  it("rejects passage changes from stages without the ability or without a sealed edge", async () => {
    const created = await createPassageGame("通道拒绝测试局");
    const state = await getGameState(handle.db, created.game.slug);

    // 起点舞台没有 open_passage 能力。
    const startStage = state.world.stages.find((stage) => stage.name === START);
    if (!startStage) {
      throw new Error("缺少起点舞台");
    }
    const rejectedByAbility = await applyStagePlan(
      handle.db,
      state.game.id,
      startStage.id,
      { actions: [{ kind: "open_passage", targetStageSeq: stageSeqOfName(state, PATH) }] },
      true,
    );
    expect(rejectedByAbility.ok).toBe(false);
    expect(
      (await getGameState(handle.db, created.game.slug)).world.connections.some(
        (connection) =>
          connection.passage === "open" && connection.toStageId === stageIdOf(state, PATH),
      ),
    ).toBe(false);

    // 闸口不能打开一条没有封闭边的通道（起点舞台）。
    const gate = state.world.stages.find((stage) => stage.name === GATE);
    if (!gate) {
      throw new Error("缺少闸口");
    }
    const rejectedByEdge = await applyStagePlan(
      handle.db,
      state.game.id,
      gate.id,
      { actions: [{ kind: "open_passage", targetStageSeq: stageSeqOfName(state, START) }] },
      true,
    );
    expect(rejectedByEdge.ok).toBe(false);

    const memories = await getGameMemories(handle.db, state.game.id);
    const gateMemory = memories.find((memory) => memory.name === GATE);
    expect(gateMemory?.messages.some((message) => message.content.includes("未开启通道"))).toBe(
      true,
    );
  });
});
