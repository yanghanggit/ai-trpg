import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { runAgentTurn } from "../src/game/agents/actor-turn/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { loadAgentMemory } from "../src/game/memory/store";
import { releaseActorControl, takeActorControl } from "../src/game/persistence/actor-controls";
import type { World } from "../src/game/world-definition/types";
import { submitRouteCognition } from "../src/game-ops/cognition";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 守烬人开局在灰烬门廊：未到访的舞台只给未探明展示占位。 */
async function newGame(handle: DatabaseHandle, name: string) {
  const created = await createGame(handle.db, {
    username: DEVELOPER_USER.username,
    name,
    world: TEST_WORLD,
  });
  await takeActorControl(handle.db, created.game.slug, "守烬人");
  return created.game.slug;
}

function toolCall(name: string, args: Record<string, unknown>) {
  return {
    id: randomUUID(),
    type: "function" as const,
    function: { name, arguments: JSON.stringify(args) },
  };
}

/** 只做一件事：回忆一条路线，然后提交。 */
class RecallRouteService implements ChatCompletionService {
  constructor(private readonly to: string) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = [
      toolCall("recall_route", { to: this.to }),
      toolCall("finish_actor_turn", {}),
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/**
 * 只关心图形状的小世界：前 `visitedCount` 个舞台算走过，其余只给未探明展示占位。
 * 默认一个都没走过（开局只在 s0），全部走过时断言里就只剩路线本身。
 */
function graphWorld(
  version: string,
  stageNames: readonly string[],
  edges: readonly { from: number; to: number; sealed?: boolean }[],
  visitedCount = 0,
): World {
  const template = TEST_WORLD.stages[0];
  if (!template) {
    throw new Error("测试世界缺少舞台模板");
  }
  const keys = stageNames.map((_, index) => `s${index}`);
  const linked = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  return {
    ...TEST_WORLD,
    contentVersion: version,
    stages: stageNames.map((name, index) => ({
      ...template,
      key: `s${index}`,
      name,
      actions: [...template.actions, "open_passage" as const],
      gates: linked.has(index) ? [{ key: `latch-${index}`, name: `门闩${index}` }] : [],
    })),
    passages: edges.map((edge) => {
      const from = keys[edge.from];
      const to = keys[edge.to];
      if (!from || !to) {
        throw new Error("测试通道指向不存在的舞台");
      }
      return {
        from,
        to,
        fromGate: `latch-${edge.from}`,
        toGate: `latch-${edge.to}`,
        forward: edge.sealed ? ("sealed" as const) : ("open" as const),
        backward: "open" as const,
      };
    }),
    visitedStages: keys
      .slice(0, visitedCount)
      .map((key) => ({ actor: "ember-keeper", stage: key })),
    actors: TEST_WORLD.actors.map((actor) => ({ ...actor, stageKey: "s0" })),
  };
}

async function newGraphGame(handle: DatabaseHandle, world: World): Promise<string> {
  const created = await createGame(handle.db, {
    username: DEVELOPER_USER.username,
    name: world.contentVersion,
    world,
  });
  await takeActorControl(handle.db, created.game.slug, "守烬人");
  return created.game.slug;
}

describe.skipIf(!testDatabaseUrl)("route recall", () => {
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

  it("routes through open edges between named stages", async () => {
    const slug = await newGame(handle, "回想路线测试局");

    const result = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "灰烬门廊", to: "断钟中殿" }],
    });
    expect(result.routes[0]).toMatchObject({
      ok: true,
      fromStageId: expect.any(String),
      toStageId: expect.any(String),
    });
  });

  it("writes the route into the actor's own memory", async () => {
    const slug = await newGame(handle, "路线写记忆测试局");

    await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "灰烬门廊", to: "灰烬门廊" }],
    });

    const recall = await recallMemory(handle, slug, "守烬人");
    expect(recall).toHaveLength(1);
    expect(recall[0]).toContain("你就在灰烬门廊，不用走。");
  });

  it("keeps the game version and the public message stream untouched", async () => {
    const slug = await newGame(handle, "路线不改版本测试局");
    await playerTurn(handle.db, slug, "守烬人", { kind: "move", to: "断钟中殿" });
    const before = await getGameState(handle.db, slug);

    await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "断钟中殿", to: "断钟中殿" }],
    });

    // 路线只写自己的记忆：状态没有变，公共事件流也没有新消息。
    const after = await getGameState(handle.db, slug);
    expect(after.game.version).toBe(before.game.version);
    expect(after.messages.length).toBe(before.messages.length);
  });

  it("records a failure memory when the endpoint is not a stage name", async () => {
    const slug = await newGame(handle, "路线序号端点测试局");
    const state = await getGameState(handle.db, slug);
    const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    if (!stage) {
      throw new Error("缺少测试舞台");
    }

    // 序号字符串不是舞台名：这次回忆的结论就是「无法寻路」，并写进自己的记忆。
    const result = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ to: `#${stage.seq}` }],
    });
    expect(result.routes[0]?.ok).toBe(false);

    const recall = await recallMemory(handle, slug, "守烬人");
    expect(recall.at(-1)).toContain("无法寻路");
    expect(recall.at(-1)).toContain(`没有叫「#${stage.seq}」的舞台`);
  });

  it("records a failure memory when no stage has that name", async () => {
    const slug = await newGame(handle, "路线未知舞台测试局");

    const result = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ to: "根本没有这个地方" }],
    });
    expect(result.routes[0]?.ok).toBe(false);

    const recall = await recallMemory(handle, slug, "守烬人");
    expect(recall.at(-1)).toContain("无法寻路：没有叫「根本没有这个地方」的舞台");
  });

  it("writes walked waypoints by name and untouched ones by handle", async () => {
    const slug = await newGraphGame(
      handle,
      graphWorld(
        "route-waypoints.v1",
        ["甲地", "乙地", "丙地"],
        [
          { from: 0, to: 1 },
          { from: 1, to: 2 },
        ],
        1,
      ),
    );
    // 甲地 → 乙地 → 丙地 是通的；走过乙地之后，它才在链上有名字。
    await playerTurn(handle.db, slug, "守烬人", { kind: "move", to: "乙地" });

    const result = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "甲地", to: "丙地" }],
    });
    expect(result.routes[0]?.ok).toBe(true);

    const recall = await recallMemory(handle, slug, "守烬人");
    // 走过的中间站写名字；没到访的终点只有实体序号，真名只出现在标题里。
    expect(recall.at(-1)).toMatch(/从甲地到丙地：\n甲地 → 乙地 → 未探明地点（2 步）/);
  });

  it("is a plan-level recall the model can trigger without spending its action", async () => {
    // NPC 回合要求 actor 没有玩家端绑定：建局绑好的那个先放开。
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "路线工具测试局",
      world: TEST_WORLD,
    });
    const slug = created.game.slug;
    await releaseActorControl(handle.db, slug, "守烬人");

    const turn = await runAgentTurn(handle.db, slug, "守烬人", new RecallRouteService("断钟中殿"));
    expect(turn.ok).toBe(true);
    expect(turn.plan?.actions).toEqual([]);
    expect(turn.plan?.routes).toHaveLength(1);

    const recall = await recallMemory(handle, slug, "守烬人");
    // 断钟中殿没走过：标题回述问题里的名字，链上只有实体序号。
    expect(recall.at(-1)).toMatch(/从灰烬门廊到断钟中殿：\n灰烬门廊 → 未探明地点（1 步）/);
  });

  it("records a failed recall when the model asks for a name that resolves to nothing", async () => {
    // NPC 记错地名：工具当轮返回「无法寻路」，这次回忆也进记忆。
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "路线工具失败测试局",
      world: TEST_WORLD,
    });
    const slug = created.game.slug;
    await releaseActorControl(handle.db, slug, "守烬人");

    const turn = await runAgentTurn(
      handle.db,
      slug,
      "守烬人",
      new RecallRouteService("根本没有这个地方"),
    );
    expect(turn.ok).toBe(true);
    expect(turn.plan?.actions).toEqual([]);
    expect(turn.plan?.routes).toBeUndefined();
    expect(turn.plan?.routeFailures).toEqual([
      {
        fromStageId: expect.any(String),
        toStageRef: "根本没有这个地方",
        reason: "unknown_stage",
      },
    ]);

    const recall = await recallMemory(handle, slug, "守烬人");
    expect(recall.at(-1)).toContain("无法寻路：没有叫「根本没有这个地方」的舞台");
  });

  it("takes an open detour when the direct edge is sealed", async () => {
    // A→B 封着，但 A→C→B 通：报通的那条，而不是只报「断」。
    const slug = await newGraphGame(
      handle,
      graphWorld(
        "route-detour.v1",
        ["甲地", "乙地", "丙地"],
        [
          { from: 0, to: 1, sealed: true },
          { from: 0, to: 2 },
          { from: 2, to: 1 },
        ],
        3,
      ),
    );

    const result = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "甲地", to: "乙地" }],
    });
    expect(result.routes[0]?.ok).toBe(true);

    const recall = await recallMemory(handle, slug, "守烬人");
    expect(recall.at(-1)).toContain("从甲地到乙地：\n甲地 → 丙地 → 乙地（2 步）");
  });

  it("renders every sealed break when no route is open", async () => {
    const slug = await newGraphGame(
      handle,
      graphWorld(
        "route-breaks.v1",
        ["甲地", "乙地", "丙地", "丁地"],
        [
          { from: 0, to: 1, sealed: true },
          { from: 0, to: 2 },
          { from: 2, to: 1, sealed: true },
          { from: 0, to: 3 },
          { from: 3, to: 1, sealed: true },
        ],
        4,
      ),
    );

    await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "甲地", to: "乙地" }],
    });

    const recall = await recallMemory(handle, slug, "守烬人");
    const text = recall.at(-1) ?? "";
    // 标题只出现一次，下面一条断点一行。
    expect(text).toContain("从甲地到乙地：\n甲地 →[封着]→ 乙地");
    expect(text.split("从甲地到乙地：")).toHaveLength(2);
    expect(text).toContain("甲地 → 丙地 →[封着]→ 乙地");
    expect(text).toContain("甲地 → 丁地 →[封着]→ 乙地");
  });

  it("stops the chain at the first sealed door it cannot see past", async () => {
    // 两道门连着封：能走到第一扇，门后面的路说不出来。
    const slug = await newGraphGame(
      handle,
      graphWorld(
        "route-truncated.v1",
        ["甲地", "乙地", "丙地"],
        [
          { from: 0, to: 1, sealed: true },
          { from: 1, to: 2, sealed: true },
        ],
        3,
      ),
    );

    await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "甲地", to: "丙地" }],
    });

    const recall = await recallMemory(handle, slug, "守烬人");
    const text = recall.at(-1) ?? "";
    // 停在第一扇门后：`…` 表示再往后的路说不出来。
    expect(text).toContain("从甲地到丙地：\n甲地 →[封着]→ 乙地 …");
  });

  it("says there is no road when the graph has no link at all", async () => {
    const slug = await newGraphGame(
      handle,
      graphWorld("route-isolated.v1", ["甲地", "乙地", "丙地"], [{ from: 0, to: 1 }], 3),
    );

    await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "甲地", to: "丙地" }],
    });

    const recall = await recallMemory(handle, slug, "守烬人");
    expect(recall.at(-1)).toContain("从甲地到丙地：\n没有能走通的路");
  });

  it("keeps writing 未探明地点 for stages the actor has never walked", async () => {
    const slug = await newGraphGame(
      handle,
      graphWorld(
        "route-anonymous.v1",
        ["甲地", "乙地", "丙地"],
        [
          { from: 0, to: 1, sealed: true },
          { from: 0, to: 2 },
          { from: 2, to: 1 },
        ],
        2,
      ),
    );

    await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "甲地", to: "乙地" }],
    });

    const recall = await recallMemory(handle, slug, "守烬人");
    const text = recall.at(-1) ?? "";
    expect(text).toMatch(/从甲地到乙地：\n甲地 → 未探明地点 → 乙地（2 步）/);
    expect(text).not.toContain("丙地");
  });
});

/** 路线回忆的结论只在 actor 记忆里，不在公共事件流里。 */
async function recallMemory(
  handle: DatabaseHandle,
  slug: string,
  actorName: string,
): Promise<string[]> {
  const state = await getGameState(handle.db, slug);
  const actor = state.world.stages
    .flatMap((stage) => stage.actors)
    .find((candidate) => candidate.name === actorName);
  if (!actor) {
    throw new Error(`缺少 actor: ${actorName}`);
  }
  const memory = await loadAgentMemory(handle.db, state.game.id, "actor", actor.id);
  return (memory?.messages ?? [])
    .filter((message) => {
      const kind = kindOf(message.metadata);
      return kind === "route_recall" || kind === "route_failed";
    })
    .map((message) => message.content);
}

function kindOf(metadata: unknown): string | undefined {
  if (typeof metadata !== "object" || metadata === null) {
    return undefined;
  }
  const kind = (metadata as { kind?: unknown }).kind;
  return typeof kind === "string" ? kind : undefined;
}
