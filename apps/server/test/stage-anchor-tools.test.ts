import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { describeStoredAnchors } from "../src/game/agents/stage-turn/anchors";
import { applyStagePlan } from "../src/game/agents/stage-turn/arbitrate";
import { buildAddAnchorTool, parseAddAnchor } from "../src/game/agents/stage-turn/tools";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { GameState } from "../src/game/kernel/game-state";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import type { World } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { anchorItemSeq } from "./item-seq";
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

function maxEntitySeq(state: GameState): number {
  const seqs: number[] = [state.world.seq];
  for (const stage of state.world.stages) {
    seqs.push(stage.seq);
    for (const anchor of stage.anchors) {
      seqs.push(anchor.seq, ...anchor.items.map((item) => item.seq));
    }
    for (const actor of stage.actors) {
      seqs.push(actor.seq, actor.signature.seq, ...actor.items.map((item) => item.seq));
    }
  }
  return Math.max(...seqs);
}

const TORCH = {
  key: "torch",
  name: "测试火把",
  look: "测试用的舞台武器。",
  kind: "weapon" as const,
  count: 1,
  stats: { damage: 7, block: 1 },
};

/** 门闩上挂着道具：用来验证「改名不动道具、带道具不能移除」。 */
const ANCHORED_ITEM_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          anchors: [
            {
              key: "latch",
              name: "门闩",
              look: "门上被灰烬塞住的门闩。",
              description: "门闩后的木楔早就朽了。",
              items: [TORCH],
            },
          ],
        }
      : stage,
  ),
  // 这一组用例只验证锚点自身；没有通道，门闩就不是通道口，可以自由移除。
  passages: [],
};

/** 没有锚点动作的舞台：三个工具都不该出现。 */
const NO_MANAGE_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate" ? { ...stage, actions: ["submit_environment"] } : stage,
  ),
};

/** 只声明新增：其余两个工具不该出现——能力是平铺的，不按组开关。 */
const ADD_ONLY_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate" ? { ...stage, actions: ["submit_environment", "add_anchor"] } : stage,
  ),
};

/** 锚点已满 8 个：用来验证运行时不能再加，删掉一个后才能再加。 */
const FULL_ANCHOR_WORLD: World = {
  ...TEST_WORLD,
  passages: [],
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          anchors: Array.from({ length: 8 }, (_, index) => ({
            key: `anchor-${index}`,
            name: `锚点${index}`,
            look: `第 ${index} 处。`,
          })),
        }
      : stage,
  ),
};

describe("anchor change text", () => {
  it("lists the items still hanging on each anchor", () => {
    const anchors = [
      {
        id: "anchor-1",
        seq: 1,
        key: "latch",
        name: "门栓",
        look: "一根新削的木栓。",
        situation: "木栓上还沾着新削的木屑。",
        description: "换成木栓。",
      },
      { id: "anchor-2", seq: 2, key: "niche", name: "壁龛", look: "门边的浅龛。" },
    ];
    const items = new Map([["latch", ["测试火把"]]]);
    expect(describeStoredAnchors(anchors, items)).toBe(
      "- 门栓\n  外观：一根新削的木栓。\n  现状：木栓上还沾着新削的木屑。\n  描述：换成木栓。\n  道具：测试火把\n- 壁龛\n  外观：门边的浅龛。",
    );
    expect(describeStoredAnchors(anchors)).toBe(
      "- 门栓\n  外观：一根新削的木栓。\n  现状：木栓上还沾着新削的木屑。\n  描述：换成木栓。\n- 壁龛\n  外观：门边的浅龛。",
    );
  });

  it("renders an empty anchor list as 无", () => {
    expect(describeStoredAnchors([], new Map())).toBe("无");
  });

  it("requires a lowercase slug key and a non-empty look to add an anchor", () => {
    expect(() => parseAddAnchor({ name: "壁龛" })).toThrow(/锚点 key/);
    expect(() => parseAddAnchor({ key: "Wall_Niche", name: "壁龛" })).toThrow(/小写 slug/);
    expect(() => parseAddAnchor({ key: "wall-niche", name: "壁龛" })).toThrow(/需要非空 look/);
    expect(parseAddAnchor({ key: "wall-niche", name: "壁龛", look: "门边的浅龛。" })).toEqual({
      kind: "add_anchor",
      key: "wall-niche",
      name: "壁龛",
      look: "门边的浅龛。",
    });
    expect(
      parseAddAnchor({
        key: "wall-niche",
        name: "壁龛",
        look: "门边的浅龛。",
        situation: "龛里落了一层新灰。",
      }),
    ).toMatchObject({ situation: "龛里落了一层新灰。" });
    expect(buildAddAnchorTool().function.parameters.required).toEqual(["key", "name", "look"]);
  });
});

describe.skipIf(!testDatabaseUrl)("stage anchor tools", () => {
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

  it("exposes only the anchor tools the stage declares", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "锚点工具能力测试局",
      world: TEST_WORLD,
    });
    const withAbility = new ScriptedService([submitStagePlan()]);
    await runStageTurn(handle.db, created.game.slug, "灰烬门廊", withAbility);
    expect(withAbility.tools).toEqual(
      expect.arrayContaining(["add_anchor", "remove_anchor", "update_anchor"]),
    );

    const noAbilityGame = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无锚点能力测试局",
      world: NO_MANAGE_WORLD,
    });
    const without = new ScriptedService([submitStagePlan()]);
    await runStageTurn(handle.db, noAbilityGame.game.slug, "灰烬门廊", without);
    expect(without.tools).not.toContain("add_anchor");
    expect(without.tools).not.toContain("remove_anchor");
    expect(without.input).toContain("可交互锚点由内容层固定");

    const addOnlyGame = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "只声明新增锚点测试局",
      world: ADD_ONLY_WORLD,
    });
    const addOnly = new ScriptedService([submitStagePlan()]);
    await runStageTurn(handle.db, addOnlyGame.game.slug, "灰烬门廊", addOnly);
    expect(addOnly.tools).toContain("add_anchor");
    expect(addOnly.tools).not.toContain("remove_anchor");
    expect(addOnly.tools).not.toContain("update_anchor");
  });

  it("adds an anchor, writes a public event and stage memory", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "新增锚点测试局",
      world: TEST_WORLD,
    });
    const result = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("add_anchor", {
          key: "wall-niche",
          name: "壁龛",
          look: "门边凹进去的浅龛。",
          description: "壁龛里的旧灯还亮着。",
        }),
        submitStagePlan(),
      ]),
    );

    expect(result.ok).toBe(true);
    expect(result.plan?.actions).toEqual([
      {
        kind: "add_anchor",
        key: "wall-niche",
        name: "壁龛",
        look: "门边凹进去的浅龛。",
        description: "壁龛里的旧灯还亮着。",
      },
    ]);
    const gate = await gateOf(created.game.slug);
    expect(gate?.anchors.map((anchor) => anchor.name)).toEqual(["门闩", "壁龛"]);
    expect(gate?.anchors[1]?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(gate?.anchors[1]?.seq).toBeGreaterThan(0);
    expect(gate?.anchors[1]?.key).toBe("wall-niche");
    const messages = (await getGameState(handle.db, created.game.slug)).messages;
    expect(messages.at(-1)).toMatchObject({ kind: "anchor_change" });
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.some((message) => message.content.includes("新增：壁龛"))).toBe(true);
  });

  it("keeps a runtime anchor key across rename and shows it to the stage", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "运行时锚点 key 测试局",
      world: TEST_WORLD,
    });
    const added = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("add_anchor", { key: "wall-niche", name: "壁龛", look: "门边凹进去的浅龛。" }),
        submitStagePlan(),
      ]),
    );
    expect(added.ok).toBe(true);

    const probe = new ScriptedService([submitStagePlan()]);
    await runStageTurn(handle.db, created.game.slug, "灰烬门廊", probe);
    expect(probe.input).toContain("壁龛（key：wall-niche）");

    const renamed = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("update_anchor", {
          targetAnchorKey: "wall-niche",
          name: "浅龛",
          look: "门边褪色的浅龛。",
          situation: "龛里落了一层新灰。",
        }),
        submitStagePlan(),
      ]),
    );
    expect(renamed.ok).toBe(true);
    const gate = await gateOf(created.game.slug);
    const anchor = gate?.anchors.find((candidate) => candidate.key === "wall-niche");
    expect(anchor?.name).toBe("浅龛");
    expect(anchor?.key).toBe("wall-niche");
    // look 创建后冻结：update 夹带 look 也不生效。
    expect(anchor?.look).toBe("门边凹进去的浅龛。");
    expect(anchor?.situation).toBe("龛里落了一层新灰。");
  });

  it("rejects invalid or duplicate anchor keys without consuming entity seq", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "锚点 key 校验测试局",
      world: TEST_WORLD,
    });
    const before = await getGameState(handle.db, created.game.slug);
    const gate = stageByName(before, "灰烬门廊");
    const beforeMax = maxEntitySeq(before);

    const duplicate = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      {
        actions: [
          { kind: "add_anchor", key: "latch", name: "另一根门闩", look: "又一扇门上的门闩。" },
        ],
      },
      true,
    );
    expect(duplicate.ok).toBe(false);
    const invalid = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      { actions: [{ kind: "add_anchor", key: "Wall_Niche", name: "壁龛", look: "门边的浅龛。" }] },
      true,
    );
    expect(invalid.ok).toBe(false);

    const afterRejects = await getGameState(handle.db, created.game.slug);
    expect(stageByName(afterRejects, "灰烬门廊").anchors.map((anchor) => anchor.key)).toEqual([
      "latch",
    ]);
    expect(maxEntitySeq(afterRejects)).toBe(beforeMax);
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(
      memory?.messages.some((message) => message.content.includes("锚点 key 重复：latch")),
    ).toBe(true);
    expect(memory?.messages.some((message) => message.content.includes("小写 slug"))).toBe(true);

    const valid = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      { actions: [{ kind: "add_anchor", key: "wall-niche", name: "壁龛", look: "门边的浅龛。" }] },
      true,
    );
    expect(valid.ok).toBe(true);
    const after = await getGameState(handle.db, created.game.slug);
    const added = stageByName(after, "灰烬门廊").anchors.find(
      (anchor) => anchor.key === "wall-niche",
    );
    expect(added?.seq).toBe(beforeMax + 1);
  });

  it("renames an anchor without losing the items hanging on it", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "改写锚点测试局",
      world: ANCHORED_ITEM_WORLD,
    });
    const before = await gateOf(created.game.slug);
    const service = new ScriptedService([
      call("update_anchor", {
        targetAnchorKey: "latch",
        name: "门栓",
        look: "一根新削的木栓，木纹还是白的。",
        description: "换成木栓。",
        situation: "门闩已经折断，只剩半截挂在环上。",
      }),
      submitStagePlan(),
    ]);
    const result = await runStageTurn(handle.db, created.game.slug, "灰烬门廊", service);

    expect(result.ok).toBe(true);
    expect(service.input).toContain("门闩（key：latch）");
    const gate = await gateOf(created.game.slug);
    expect(gate?.anchors.map((anchor) => [anchor.key, anchor.name])).toEqual([["latch", "门栓"]]);
    expect(gate?.anchors[0]?.look).toBe("门上被灰烬塞住的门闩。");
    expect(gate?.anchors[0]?.id).toBe(before?.anchors[0]?.id);
    expect(gate?.anchors[0]?.seq).toBe(before?.anchors[0]?.seq);
    expect(gate?.anchors[0]?.items.map((item) => item.name)).toEqual(["测试火把"]);
    // 事件里的锚点清单要能看出来道具还挂在上面。
    const messages = (await getGameState(handle.db, created.game.slug)).messages;
    expect(messages.at(-1)?.content).toContain("外观：门上被灰烬塞住的门闩。");
    expect(messages.at(-1)?.content).toContain("现状：门闩已经折断，只剩半截挂在环上。");
    expect(messages.at(-1)?.content).toContain("描述：换成木栓。");
    expect(messages.at(-1)?.content).toContain("道具：测试火把");

    // 旧名字不再是引用；同一锚点的稳定 key 改名后仍然可用。
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "pickup",
        anchor: "门闩",
        item: await anchorItemSeq(handle.db, created.game.slug, "灰烬门廊", "门栓", "测试火把"),
      }),
    ).rejects.toThrow("当前舞台没有这个可交互锚点");
    const picked = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      anchor: "latch",
      item: await anchorItemSeq(handle.db, created.game.slug, "灰烬门廊", "门栓", "测试火把"),
    });
    expect(picked.ok).toBe(true);
    expect((await gateOf(created.game.slug))?.anchors[0]?.items).toEqual([]);
  });

  it("rejects anchor writes the stage did not declare", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "未声明锚点能力测试局",
      world: NO_MANAGE_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const gate = stageByName(state, "灰烬门廊");

    const ok = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      { actions: [{ kind: "add_anchor", key: "wall-niche", name: "壁龛", look: "门边的浅龛。" }] },
      true,
    );
    expect(ok.ok).toBe(false);
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.at(-1)?.content).toContain("没有 add_anchor 能力");
  });

  it("rejects actor names in anchor text", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "锚点守卫测试局",
      world: TEST_WORLD,
    });
    const leak = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("add_anchor", { key: "guard-latch", name: "守烬人的门闩", look: "灰烬里的门闩。" }),
        submitStagePlan(),
      ]),
    );
    expect(leak.ok).toBe(false);
    let memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.at(-1)?.content).toContain("不能包含角色名");

    const lookLeak = await applyStagePlan(
      handle.db,
      created.game.id,
      (await gateOf(created.game.slug))?.id ?? "",
      {
        actions: [
          {
            kind: "add_anchor",
            key: "look-leak",
            name: "门边的木牌",
            look: "守烬人刻下的木牌。",
          },
        ],
      },
      true,
    );
    expect(lookLeak.ok).toBe(false);
    memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.at(-1)?.content).toContain("不能包含角色名");
  });

  it("clears description and situation when update_anchor omits them", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "锚点完整快照测试局",
      world: ANCHORED_ITEM_WORLD,
    });
    const gate = await gateOf(created.game.slug);
    const latch = gate?.anchors[0];
    if (!latch) {
      throw new Error("缺少门闩锚点");
    }
    const seeded = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      {
        actions: [
          {
            kind: "update_anchor",
            targetAnchorKey: "latch",
            name: "门闩",
            description: "门闩后的木楔早就朽了。",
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
      { actions: [{ kind: "update_anchor", targetAnchorKey: "latch", name: "门闩" }] },
      true,
    );
    expect(cleared.ok).toBe(true);
    const next = await gateOf(created.game.slug);
    expect(next?.anchors[0]?.look).toBe("门上被灰烬塞住的门闩。");
    expect(next?.anchors[0]?.description).toBeUndefined();
    expect(next?.anchors[0]?.situation).toBeUndefined();
  });

  it("applies multiple anchor writes in one turn in order", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多锚点写入测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const gate = stageByName(state, "灰烬门廊");
    const result = await applyStagePlan(
      handle.db,
      created.game.id,
      gate.id,
      {
        actions: [
          { kind: "add_anchor", key: "wall-niche", name: "壁龛", look: "门边的浅龛。" },
          {
            kind: "add_anchor",
            key: "hidden-compartment",
            name: "暗格",
            look: "地砖缝里的一块暗格。",
          },
          {
            kind: "update_anchor",
            targetAnchorKey: "latch",
            name: "门栓",
            situation: "门闩已被换过。",
          },
        ],
      },
      true,
    );
    expect(result.ok).toBe(true);
    const next = await getGameState(handle.db, created.game.slug);
    const anchors = stageByName(next, "灰烬门廊").anchors;
    expect(anchors.map((anchor) => [anchor.key, anchor.name])).toEqual([
      ["latch", "门栓"],
      ["wall-niche", "壁龛"],
      ["hidden-compartment", "暗格"],
    ]);
    expect(new Set(anchors.map((anchor) => anchor.id)).size).toBe(3);
    expect(anchors.every((anchor) => anchor.seq > 0)).toBe(true);
    expect(anchors.map((anchor) => anchor.look)).toEqual([
      "门板上被灰烬塞住的门闩。",
      "门边的浅龛。",
      "地砖缝里的一块暗格。",
    ]);
    expect(anchors[0]?.situation).toBe("门闩已被换过。");
    expect(
      next.messages.filter((message) => message.content.includes("锚点发生了变化")),
    ).toHaveLength(3);
  });

  it("rejects add_anchor at eight anchors and allows it after a removal", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "锚点上限测试局",
      world: FULL_ANCHOR_WORLD,
    });
    const overLimit = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("add_anchor", { key: "anchor-8", name: "锚点8", look: "第 8 处。" }),
        submitStagePlan(),
      ]),
    );
    expect(overLimit.ok).toBe(false);
    expect((await gateOf(created.game.slug))?.anchors.map((anchor) => anchor.key)).toEqual(
      Array.from({ length: 8 }, (_, index) => `anchor-${index}`),
    );

    const freed = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("remove_anchor", { targetAnchorKey: "anchor-0" }),
        call("add_anchor", { key: "anchor-8", name: "锚点8", look: "第 8 处。" }),
        submitStagePlan(),
      ]),
    );
    expect(freed.ok).toBe(true);
    const anchors = (await gateOf(created.game.slug))?.anchors ?? [];
    expect(anchors).toHaveLength(8);
    expect(anchors.map((anchor) => anchor.key)).toContain("anchor-8");
    expect(anchors.map((anchor) => anchor.key)).not.toContain("anchor-0");
  });

  it("removes an anchor together with the items hanging on it", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "移除带道具锚点测试局",
      world: ANCHORED_ITEM_WORLD,
    });
    const result = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([call("remove_anchor", { targetAnchorKey: "latch" }), submitStagePlan()]),
    );

    expect(result.ok).toBe(true);
    const gate = await gateOf(created.game.slug);
    expect(gate?.anchors).toEqual([]);
    // 道具随锚点一起移除，事件里要写清带走了什么。
    const messages = (await getGameState(handle.db, created.game.slug)).messages;
    expect(messages.at(-1)?.content).toContain("带走 测试火把");
    const memory = (await getGameMemories(handle.db, created.game.id)).find(
      (item) => item.name === "灰烬门廊",
    );
    expect(memory?.messages.at(-1)?.content).toContain("带走 测试火把");
  });

  it("removes an empty anchor and rejects duplicate names", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "移除空锚点测试局",
      // 这里只验证锚点自身；去掉通道，门闩就不是通道口，可以自由移除。
      world: { ...TEST_WORLD, passages: [] },
    });
    const duplicate = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([
        call("add_anchor", { key: "another-latch", name: "门闩", look: "又一扇门上的门闩。" }),
        submitStagePlan(),
      ]),
    );
    expect(duplicate.ok).toBe(false);

    const removed = await runStageTurn(
      handle.db,
      created.game.slug,
      "灰烬门廊",
      new ScriptedService([call("remove_anchor", { targetAnchorKey: "latch" }), submitStagePlan()]),
    );
    expect(removed.ok).toBe(true);
    expect((await gateOf(created.game.slug))?.anchors).toEqual([]);
  });
});
