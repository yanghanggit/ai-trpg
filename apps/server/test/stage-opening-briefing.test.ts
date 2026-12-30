import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { compactMemory } from "../src/game/agents/compact";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { StageActionKind } from "../src/game/kernel/actor-action";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { getGameMemories } from "../src/game/memory/store";
import { parseWorldContent } from "../src/game/world-definition";
import type { World } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 门廊的基线环境里不写天气，天气与持续要求放在开场简报里。 */
const WEATHER_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          actions: [...stage.actions, "apply_status_effect"] as StageActionKind[],
          openingBriefing: [
            { key: "weather", label: "天气", value: "暴雨，门廊顶上漏得站不住人" },
            {
              key: "task",
              label: "这一回合要做的",
              value: "把漏进来的雨写进 environment；檐下站不住人",
            },
          ],
        }
      : stage,
  ),
};

/** 压缩只要一段非空摘要：这一段测试盯的是开场标记，不是摘要质量。 */
class SummaryService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "压缩摘要：门廊仍在漏雨，雨还没有停。" },
      finishReason: "stop",
    });
  }
}

function call(name: string): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name, arguments: "{}" },
  };
}

class ScriptedService implements ChatCompletionService {
  tools: string[] = [];
  input = "";
  history: string[] = [];

  constructor(private readonly calls: ToolCall[]) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    this.input = request.inputMessage;
    this.history = (request.messages ?? []).map((message) =>
      typeof message.content === "string" ? message.content : "",
    );
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls: this.calls },
      finishReason: "tool_calls",
      toolCalls: this.calls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("舞台开场简报", () => {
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

  const newGame = async (world: World, name: string) => {
    const created = await createGame(handle.db, { username: DEVELOPER_USER.username, name, world });
    return created.game.slug;
  };

  it("把开场简报从内容层物化到舞台行上", async () => {
    const slug = await newGame(WEATHER_WORLD, "简报·物化");
    const state = await getGameState(handle.db, slug);
    const gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    expect(gate?.openingBriefing.map((entry) => entry.key)).toEqual(["weather", "task"]);
    expect(gate?.environment).not.toContain("暴雨");
  });

  it("第一次推动舞台时把开场简报写进记忆，当回合就看得见", async () => {
    const slug = await newGame(WEATHER_WORLD, "简报·首次注入");
    const service = new ScriptedService([call("finish_stage_turn")]);
    await runStageTurn(handle.db, slug, "灰烬门廊", service);

    const memories = await getGameMemories(
      handle.db,
      (await getGameState(handle.db, slug)).game.id,
    );
    const gate = memories.find((item) => item.name === "灰烬门廊");
    const briefs = (gate?.messages ?? []).filter(
      (message) => memoryKind(message.metadata) === MEMORY_KINDS.stageOpeningBriefing,
    );
    expect(briefs).toHaveLength(1);
    expect(briefs[0]?.content).toContain("# 开场简报");
    expect(briefs[0]?.content).toContain("天气：暴雨，门廊顶上漏得站不住人");
    expect(briefs[0]?.content).toContain("这一回合要做的：把漏进来的雨写进 environment");
    // 当回合就看得见：这一回合喂给模型的历史里已经有它。
    expect(service.history.some((content) => content.includes("# 开场简报"))).toBe(true);
  });

  it("只注入一次：第二回合不再重复写", async () => {
    const slug = await newGame(WEATHER_WORLD, "简报·幂等");
    await runStageTurn(
      handle.db,
      slug,
      "灰烬门廊",
      new ScriptedService([call("finish_stage_turn")]),
    );
    await runStageTurn(
      handle.db,
      slug,
      "灰烬门廊",
      new ScriptedService([call("finish_stage_turn")]),
    );

    const memories = await getGameMemories(
      handle.db,
      (await getGameState(handle.db, slug)).game.id,
    );
    const gate = memories.find((item) => item.name === "灰烬门廊");
    expect(
      (gate?.messages ?? []).filter(
        (message) => memoryKind(message.metadata) === MEMORY_KINDS.stageOpeningBriefing,
      ),
    ).toHaveLength(1);
  });

  it("压缩之后不重演开场：简报与基线都只写一次", async () => {
    const slug = await newGame(WEATHER_WORLD, "简报·压缩后不重灌");
    await runStageTurn(
      handle.db,
      slug,
      "灰烬门廊",
      new ScriptedService([call("finish_stage_turn")]),
    );

    const gameId = (await getGameState(handle.db, slug)).game.id;
    await compactMemory(
      handle.db,
      slug,
      { ownerType: "stage", ref: "灰烬门廊" },
      new SummaryService(),
    );

    // 压缩把开场吃掉了：消息里没有它们，只剩摘要。
    const gate = (await getGameMemories(handle.db, gameId)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(countKind(gate, MEMORY_KINDS.stageOpeningBriefing)).toBe(0);
    expect(countKind(gate, MEMORY_KINDS.stageOpeningSnapshot)).toBe(0);
    expect(countKind(gate, MEMORY_KINDS.compactedMemory)).toBe(1);

    // 再推一次：不能因为「消息里找不到」就把开场重演一遍。
    await runStageTurn(
      handle.db,
      slug,
      "灰烬门廊",
      new ScriptedService([call("finish_stage_turn")]),
    );

    const gateAgain = (await getGameMemories(handle.db, gameId)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(countKind(gateAgain, MEMORY_KINDS.stageOpeningBriefing)).toBe(0);
    expect(countKind(gateAgain, MEMORY_KINDS.stageOpeningSnapshot)).toBe(0);
  });

  it("没有开场简报的舞台不写记忆", async () => {
    const slug = await newGame(TEST_WORLD, "简报·没有");
    await runStageTurn(
      handle.db,
      slug,
      "灰烬门廊",
      new ScriptedService([call("finish_stage_turn")]),
    );

    const memories = await getGameMemories(
      handle.db,
      (await getGameState(handle.db, slug)).game.id,
    );
    const gate = memories.find((item) => item.name === "灰烬门廊");
    expect(
      (gate?.messages ?? []).some(
        (message) => memoryKind(message.metadata) === MEMORY_KINDS.stageOpeningBriefing,
      ),
    ).toBe(false);
  });

  it("开场简报 key 重复由内容校验拒绝", () => {
    const broken: World = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              openingBriefing: [
                { key: "weather", label: "天气", value: "下雨" },
                { key: "weather", label: "天时", value: "入夜" },
              ],
            }
          : stage,
      ),
    };
    expect(() => parseWorldOrThrow(broken)).toThrow(/舞台开场简报的 key 重复/);
  });

  it("开场简报 label 在同一舞台内按归一化名字唯一", () => {
    const broken: World = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              openingBriefing: [
                { key: "weather", label: "ＡＢ", value: "下雨" },
                { key: "mood", label: "AB", value: "入夜" },
              ],
            }
          : stage,
      ),
    };
    expect(() => parseWorldOrThrow(broken)).toThrow(/舞台开场简报的 label 重复/);
  });

  it("开场简报里的角色名由内容校验拒绝：它会被抄进给角色看的文本", () => {
    const broken: World = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              openingBriefing: [
                { key: "task", label: "这一回合要做的", value: "给守烬人施予「淋湿」" },
              ],
            }
          : stage,
      ),
    };
    expect(() => parseWorldOrThrow(broken)).toThrow(/舞台开场简报不能包含角色名/);
  });
});

/** 某个记忆里某类消息的条数。 */
function countKind(
  memory: { messages: { metadata?: unknown }[] } | undefined,
  kind: string,
): number {
  return (memory?.messages ?? []).filter((message) => memoryKind(message.metadata) === kind).length;
}

/** metadata 是 `unknown`：按存储形状取 `kind`。 */
function memoryKind(metadata: unknown): string | undefined {
  return typeof metadata === "object" && metadata !== null
    ? (metadata as { kind?: string }).kind
    : undefined;
}

function parseWorldOrThrow(world: World) {
  return parseWorldContent({ ...world });
}
