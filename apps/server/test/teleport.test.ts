import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { visitedTeleportTargetsFor } from "../src/game/actor-state/visit";
import { getActorView } from "../src/game/client-view/actor";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { loadAgentMemory } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import type { World } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import { buildActorTurnInput } from "./actor-turn-input";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function teleportWorld(blockedNave = false): World {
  return {
    ...TEST_WORLD,
    contentVersion: "test-teleport.v1",
    stages: TEST_WORLD.stages.map((stage) =>
      stage.key === "nave" && blockedNave ? { ...stage, teleportBlocked: true } : stage,
    ),
    actors: TEST_WORLD.actors.map((actor) =>
      actor.key === "ember-keeper"
        ? { ...actor, actions: [...actor.actions, "teleport" as const] }
        : actor,
    ),
  };
}

describe.skipIf(!testDatabaseUrl)("teleport", () => {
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

  const createGameWith = async (name: string, world: World) => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    return created;
  };

  it("records the starting stage and no visited candidates until another stage is visited", async () => {
    const created = await createGameWith("传送初始测试局", teleportWorld());
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!keeper) {
      throw new Error("缺少守烬人");
    }
    const gate = state.world.stages.find((stage) => stage.key === "gate");
    if (!gate) {
      throw new Error("缺少灰烬门廊");
    }

    expect(
      state.visits.filter((visit) => visit.actorId === keeper.id).map((v) => v.stageId),
    ).toEqual([gate.id]);
    expect(visitedTeleportTargetsFor(state, keeper, gate)).toEqual([]);

    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    // 起点就在脚下：去过，所以名字与人数都知道（门廊里有两个活人）。
    const visited = view.knownWorld.places.filter((place) => place.visited);
    expect(visited.map(({ name }) => name)).toEqual(["灰烬门廊"]);
    expect(visited[0]?.headcount).toBe(2);
    // 没去过的出口只有展示占位：名字与人数要等走进去才知道。
    expect(view.stage.exits.map((exit) => [exit.name, exit.headcount])).toEqual([[null, null]]);
  });

  it("teleports to any stage whose name resolves, even without a visit", async () => {
    const created = await createGameWith("传送真名测试局", teleportWorld());
    const result = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "teleport",
      to: "断钟中殿",
    });
    expect(result.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const nave = state.world.stages.find((stage) => stage.key === "nave");
    if (!keeper || !nave) {
      throw new Error("缺少测试数据");
    }
    expect(nave.actors.some((actor) => actor.id === keeper.id)).toBe(true);
    expect(state.visits.filter((visit) => visit.actorId === keeper.id)).toHaveLength(2);
    const message = state.messages.at(-1);
    expect(message?.kind).toBe("teleport");
    expect(message?.content).toBe("守烬人从灰烬门廊传送到断钟中殿。");
    // 传送没有门：payload 只有起止舞台，文案里没有通道口名字。
    expect(message?.payload).toEqual({
      fromStageId: state.world.stages.find((stage) => stage.key === "gate")?.id,
      toStageId: nave.id,
    });
    expect(message?.content).not.toContain("「");

    const gate = state.world.stages.find((stage) => stage.key === "gate");
    if (!gate) {
      throw new Error("缺少门廊");
    }
    const gateMemory = await loadAgentMemory(handle.db, created.game.id, "stage", gate.id);
    const naveMemory = await loadAgentMemory(handle.db, created.game.id, "stage", nave.id);
    const teleportLines = (memory: typeof gateMemory) =>
      memory?.messages
        .filter((entry) => entry.content.includes("守烬人传送"))
        .map((entry) => entry.content)
        .join("\n") ?? "";
    expect(teleportLines(gateMemory)).toContain("# 舞台事件\n守烬人传送离开了灰烬门廊。");
    expect(teleportLines(naveMemory)).toContain("# 舞台事件\n守烬人传送抵达了断钟中殿。");
  });

  it("only accepts a stage name: ordinal-looking text is not a name", async () => {
    const created = await createGameWith("传送序号测试局", teleportWorld());
    const state = await getGameState(handle.db, created.game.slug);
    const nave = state.world.stages.find((stage) => stage.key === "nave");
    if (!nave) {
      throw new Error("缺少测试数据");
    }
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "teleport", to: `#${nave.seq}` }),
    ).rejects.toThrow(/目标舞台不存在/);
  });

  it("refuses a name that resolves to no stage", async () => {
    const created = await createGameWith("传送未知舞台测试局", teleportWorld());
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "teleport", to: "没有这个地方" }),
    ).rejects.toThrow(/目标舞台不存在/);
  });

  it("teleports to a visited, unblocked stage and records the arrival", async () => {
    const created = await createGameWith("传送成功测试局", teleportWorld());
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: "断钟中殿" });

    const before = await getGameState(handle.db, created.game.slug);
    const keeper = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const gate = before.world.stages.find((stage) => stage.key === "gate");
    const nave = before.world.stages.find((stage) => stage.key === "nave");
    if (!keeper || !gate || !nave) {
      throw new Error("缺少测试数据");
    }
    expect(visitedTeleportTargetsFor(before, keeper, nave)).toEqual([gate]);
    const input = buildActorTurnInput(before, { actor: keeper, stage: nave });
    expect(input).toContain("可传送（写对真名即可；下列是去过的、未禁传的）");
    expect(input).toContain("灰烬门廊");

    const result = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "teleport",
      to: "灰烬门廊",
    });
    expect(result.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    expect(
      after.world.stages
        .find((stage) => stage.key === "gate")
        ?.actors.some((actor) => actor.name === "守烬人"),
    ).toBe(true);
    const visits = after.visits.filter((visit) => visit.actorId === keeper.id);
    expect(visits.map((visit) => visit.stageId).sort()).toEqual([gate.id, nave.id].sort());
    expect(after.messages.at(-1)?.kind).toBe("teleport");
  });

  it("blocks teleport out of a teleport_blocked stage", async () => {
    const created = await createGameWith("传送禁出测试局", teleportWorld(true));
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: "断钟中殿" });

    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "teleport", to: "灰烬门廊" }),
    ).rejects.toThrow(/禁止传送/);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.world.stages.find((stage) => stage.key === "nave")?.teleportBlocked).toBe(true);
  });

  it("blocks teleport into a teleport_blocked stage", async () => {
    const created = await createGameWith("传送禁入测试局", teleportWorld(true));

    // 走进被禁传的中殿是允许的：teleport_blocked 只影响 teleport。
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: "断钟中殿" });
    const afterMove = await getGameState(handle.db, created.game.slug);
    expect(
      afterMove.world.stages
        .find((stage) => stage.key === "nave")
        ?.actors.some((actor) => actor.name === "守烬人"),
    ).toBe(true);

    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: "灰烬门廊" });
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "teleport", to: "断钟中殿" }),
    ).rejects.toThrow(/禁止传送/);
  });

  it("requires the actor to have the teleport action", async () => {
    const created = await createGameWith("传送能力测试局", TEST_WORLD);
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "teleport", to: "断钟中殿" }),
    ).rejects.toThrow(/不能使用动作: teleport/);
  });
});
