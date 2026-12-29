import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { applyStagePlan } from "../src/game/agents/stage-turn/arbitrate";
import { buildUpdateZoneTool, parseUpdateZone } from "../src/game/agents/stage-turn/tools";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { describeZoneEntries } from "../src/game/agents/stage-turn/zones";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { GameState } from "../src/game/kernel/game-state";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import type { World } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { zoneItemSeq } from "./item-seq";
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

function submitStagePlan(): ToolCall {
  return call("finish_stage_turn");
}

/** 一轮里返回给定调用；同时记录本轮暴露的工具与输入。 */
class ScriptedService implements ChatCompletionService {
  tools: string[] = [];
  input = "";

  constructor(private readonly calls: ToolCall[]) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    this.input = request.inputMessage;
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls: this.calls },
      finishReason: "tool_calls",
      toolCalls: this.calls,
    });
  }
}

function stageByName(state: GameState, name: string) {
  const stage = state.world.stages.find((candidate) => candidate.name === name);
  if (!stage) {
    throw new Error(`缺少舞台: ${name}`);
  }
  return stage;
}

const TORCH = {
  key: "torch",
  name: "测试火把",
  look: "测试用的舞台武器。",
  kind: "weapon" as const,
  count: 1,
  stats: { damage: 7, block: 1 },
};

/** 门闩区域上挂着道具：用来验证更新现状不动冻结字段与挂载道具。 */
const ZONED_ITEM_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) => ({
    ...stage,
    gates: [],
    ...(stage.key === "gate"
      ? {
          zones: [
            {
              key: "latch",
              name: "门闩",
              situation: "门上被灰烬塞住的门闩。",
              items: [TORCH],
            },
          ],
        }
      : {}),
  })),
  passages: [],
};

/** 没有区域能力的舞台：update_zone 不该出现。 */
const NO_MANAGE_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate" ? { ...stage, actions: ["submit_environment"] } : stage,
  ),
};

describe("zone change text", () => {
  it("lists the items still hanging on each zone", () => {
    const zones = [
      {
        id: "zone-1",
        key: "latch",
        name: "门栓",
        situation: "木栓上还沾着新削的木屑。",
      },
      { id: "zone-2", key: "niche", name: "壁龛" },
    ];
    const items = new Map([["latch", ["测试火把"]]]);
    expect(describeZoneEntries(zones, items)).toBe(
      "- 门栓\n  现状：木栓上还沾着新削的木屑。\n  道具：测试火把\n- 壁龛",
    );
    expect(describeZoneEntries(zones)).toBe("- 门栓\n  现状：木栓上还沾着新削的木屑。\n- 壁龛");
  });

  it("renders an empty zone list as 无", () => {
    expect(describeZoneEntries([], new Map())).toBe("无");
  });

  it("only accepts a zone key and optional situation", () => {
    expect(() => parseUpdateZone({})).toThrow(/targetZoneKey/);
    expect(parseUpdateZone({ targetZoneKey: " latch " })).toEqual({
      kind: "update_zone",
      targetZoneKey: "latch",
    });
    expect(
      parseUpdateZone({ targetZoneKey: "latch", situation: " 门闩上落了一层新灰。 " }),
    ).toEqual({
      kind: "update_zone",
      targetZoneKey: "latch",
      situation: "门闩上落了一层新灰。",
    });
    const tool = buildUpdateZoneTool(["latch"]);
    expect(tool.function.parameters.required).toEqual(["targetZoneKey"]);
    expect(tool.function.parameters.properties).toMatchObject({
      targetZoneKey: { enum: ["latch"] },
    });
    expect(tool.function.parameters.properties).not.toHaveProperty("name");
    expect(tool.function.parameters.properties).not.toHaveProperty("look");
  });
});

describe.skipIf(!testDatabaseUrl)("stage zone tools", () => {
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

  const gateOf = async (slug: string) => {
    const state = await getGameState(handle.db, slug);
    return state.world.stages.find((stage) => stage.name === "灰烬门廊");
  };

  it("exposes update_zone only when the stage declares it and has zones", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "区域工具能力测试局",
      world: TEST_WORLD,
    });
    const withAbility = new ScriptedService([submitStagePlan()]);
    await runStageTurn(handle.db, created.game.slug, "灰烬门廊", withAbility);
    expect(withAbility.tools).toContain("update_zone");
    expect(withAbility.input).toContain("区域");

    const noAbilityGame = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无区域能力测试局",
      world: NO_MANAGE_WORLD,
    });
    const without = new ScriptedService([submitStagePlan()]);
    await runStageTurn(handle.db, noAbilityGame.game.slug, "灰烬门廊", without);
    expect(without.tools).not.toContain("update_zone");
    expect(without.input).toContain("区域由内容层固定");
  });

  it("updates only situation, writes a public event and stage memory", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "更新区域现状测试局",
      world: ZONED_ITEM_WORLD,
    });
    const before = await gateOf(created.game.slug);
    const beforeZone = before?.zones[0];
    if (!beforeZone) {
      throw new Error("缺少门闩区域");
    }
    const result = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("update_zone", {
          targetZoneKey: "latch",
          situation: "门闩上落了一层新灰，旁边的铁链松开了半圈。",
          name: "夹带的名字不生效",
          key: "another-key",
          look: "夹带的外观不生效",
        }),
        submitStagePlan(),
      ]),
    );

    expect(result.ok).toBe(true);
    expect(result.plan?.actions).toEqual([
      {
        kind: "update_zone",
        targetZoneKey: "latch",
        situation: "门闩上落了一层新灰，旁边的铁链松开了半圈。",
      },
    ]);
    const gate = await gateOf(created.game.slug);
    expect(gate?.zones).toHaveLength(1);
    expect(gate?.zones[0]).toMatchObject({
      id: beforeZone.id,
      key: "latch",
      name: "门闩",
      situation: "门闩上落了一层新灰，旁边的铁链松开了半圈。",
    });
    expect(gate?.zones[0]?.items.map((item) => item.name)).toEqual(["测试火把"]);
    const messages = (await getGameState(handle.db, created.game.slug)).messages;
    expect(messages.at(-1)).toMatchObject({ kind: "zone_change" });
    expect(messages.at(-1)?.content).toContain("区域发生了变化");
    expect(messages.at(-1)?.content).toContain("道具：测试火把");
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(
      memory?.messages.some((message) =>
        message.content.includes("门闩上落了一层新灰，旁边的铁链松开了半圈。"),
      ),
    ).toBe(true);
  });

  it("rejects update_zone when the stage did not declare it", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "未声明区域能力测试局",
      world: NO_MANAGE_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const gate = stageByName(state, "灰烬门廊");

    const result = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      { actions: [{ kind: "update_zone", targetZoneKey: "latch", situation: "门闩上落了新灰。" }] },
      true,
    );
    expect(result.ok).toBe(false);
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.at(-1)?.content).toContain("没有 update_zone 能力");
  });

  it("rejects actor names in zone situation", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "区域守卫测试局",
      world: TEST_WORLD,
    });
    const leak = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("update_zone", { targetZoneKey: "latch", situation: "守烬人刚碰过门闩。" }),
        submitStagePlan(),
      ]),
    );
    expect(leak.ok).toBe(false);
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.at(-1)?.content).toContain("不能包含角色名");
  });

  it("clears situation when update_zone omits it", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "区域完整快照测试局",
      world: ZONED_ITEM_WORLD,
    });
    const gate = await gateOf(created.game.slug);
    if (!gate) {
      throw new Error("缺少灰烬门廊");
    }
    const seeded = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      {
        actions: [
          {
            kind: "update_zone",
            targetZoneKey: "latch",
            situation: "门闩上搭着一根断绳。",
          },
        ],
      },
      true,
    );
    expect(seeded.ok).toBe(true);

    const cleared = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      { actions: [{ kind: "update_zone", targetZoneKey: "latch" }] },
      true,
    );
    expect(cleared.ok).toBe(true);
    const next = await gateOf(created.game.slug);
    expect(next?.zones[0]?.situation).toBeUndefined();
    expect(next?.zones[0]?.items.map((item) => item.name)).toEqual(["测试火把"]);
  });

  it("applies multiple zone updates in one turn in order and keeps frozen fields", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多区域写入测试局",
      world: ZONED_ITEM_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const gate = stageByName(state, "灰烬门廊");
    const original = gate.zones[0];
    if (!original) {
      throw new Error("缺少门闩区域");
    }
    const result = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      {
        actions: [
          { kind: "update_zone", targetZoneKey: "latch", situation: "门闩上落了第一层灰。" },
          { kind: "update_zone", targetZoneKey: "latch", situation: "门闩上落了第二层灰。" },
        ],
      },
      true,
    );
    expect(result.ok).toBe(true);
    const next = await getGameState(handle.db, created.game.slug);
    const zone = stageByName(next, "灰烬门廊").zones[0];
    expect(zone).toMatchObject({
      id: original.id,
      key: original.key,
      name: original.name,
      situation: "门闩上落了第二层灰。",
    });
    expect(zone?.items.map((item) => item.name)).toEqual(["测试火把"]);
    expect(
      next.messages.filter((message) => message.content.includes("区域发生了变化")),
    ).toHaveLength(2);
  });

  it("rejects unknown zone keys", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "未知区域测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const gate = stageByName(state, "灰烬门廊");
    const result = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      { actions: [{ kind: "update_zone", targetZoneKey: "missing", situation: "无。" }] },
      true,
    );
    expect(result.ok).toBe(false);
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.at(-1)?.content).toContain("当前舞台没有这个区域: missing");
  });

  it("pickup still reads zone items after zone updates", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "更新区域后拾取测试局",
      world: ZONED_ITEM_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const gate = await gateOf(created.game.slug);
    if (!gate) {
      throw new Error("缺少灰烬门廊");
    }
    await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      { actions: [{ kind: "update_zone", targetZoneKey: "latch", situation: "门闩上落了新灰。" }] },
      true,
    );
    const picked = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      zone: "门闩",
      item: await zoneItemSeq(handle.db, created.game.slug, "灰烬门廊", "门闩", "测试火把"),
    });
    expect(picked.ok).toBe(true);
    expect((await gateOf(created.game.slug))?.zones[0]?.items).toEqual([]);
  });
});
