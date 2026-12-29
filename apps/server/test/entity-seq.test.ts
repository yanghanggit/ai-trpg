import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { GameState } from "../src/game/kernel/game-state";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { DEVELOPER_USER } from "../src/identity";
import { anchorItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const PICKUP_WORLD = {
  ...TEST_WORLD,
  // 这一组只验道具流转：没有通道，门闩就是普通锚点，道具挂在它上面才是合法的。
  passages: [],
  stages: TEST_WORLD.stages.map((stage) => ({
    ...stage,
    gates: [],
    ...(stage.key === "gate"
      ? {
          anchors: (stage.anchors ?? []).map((anchor) => ({
            ...anchor,
            items: [
              {
                key: "test-torch",
                name: "测试火把",
                look: "测试用的舞台武器。",
                kind: "weapon" as const,
                count: 1,
                stats: { damage: 7, block: 1 },
              },
            ],
          })),
        }
      : {}),
  })),
};

function entityRows(state: GameState): { key: string; seq: number }[] {
  const rows: { key: string; seq: number }[] = [
    { key: `world:${state.world.name}`, seq: state.world.seq },
  ];
  for (const stage of state.world.stages) {
    rows.push({ key: `stage:${stage.name}`, seq: stage.seq });
    for (const anchor of stage.anchors) {
      rows.push({ key: `anchor:${stage.name}:${anchor.key}`, seq: anchor.seq });
    }
    for (const gate of stage.gates) {
      rows.push({ key: `gate:${stage.name}:${gate.key}`, seq: gate.seq });
      if (gate.scenery !== undefined) {
        rows.push({ key: `item:${gate.scenery.name}`, seq: gate.scenery.seq });
      }
    }
    for (const item of stage.anchors.flatMap((anchor) => anchor.items)) {
      rows.push({ key: `item:${item.name}`, seq: item.seq });
    }
    for (const actor of stage.actors) {
      rows.push({ key: `actor:${actor.name}`, seq: actor.seq });
      rows.push({ key: `signature:${actor.name}`, seq: actor.signature.seq });
      for (const item of actor.items) {
        rows.push({ key: `item:${item.name}`, seq: item.seq });
      }
    }
  }
  return rows;
}

function maxSeq(state: GameState): number {
  return Math.max(...entityRows(state).map((row) => row.seq));
}

describe.skipIf(!testDatabaseUrl)("entity seq", () => {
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

  it("assigns a dense, unique sequence across world, stages, anchors, actors, signatures and items", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "序号测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const seqs = entityRows(state).map((row) => row.seq);

    expect(new Set(seqs).size).toBe(seqs.length);
    expect(Math.min(...seqs)).toBe(1);
    expect(Math.max(...seqs)).toBe(seqs.length);
    expect(seqs.every((seq) => Number.isInteger(seq) && seq > 0)).toBe(true);
  });

  it("gives the same content the same order in every game", async () => {
    const first = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "序号复现甲",
      world: TEST_WORLD,
    });
    const second = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "序号复现乙",
      world: TEST_WORLD,
    });

    const firstRows = entityRows(await getGameState(handle.db, first.game.slug));
    const secondRows = entityRows(await getGameState(handle.db, second.game.slug));
    expect(Object.fromEntries(secondRows.map((row) => [row.key, row.seq]))).toEqual(
      Object.fromEntries(firstRows.map((row) => [row.key, row.seq])),
    );
  });

  it("keeps the item's sequence when it changes owner", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "序号拾取局",
      world: PICKUP_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const before = await getGameState(handle.db, created.game.slug);
    const torchBefore = before.world.stages
      .flatMap((stage) => stage.anchors.flatMap((anchor) => anchor.items))
      .find((item) => item.name === "测试火把");
    const picked = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      anchor: "门闩",
      item: await anchorItemSeq(handle.db, created.game.slug, "灰烬门廊", "门闩", "测试火把"),
    });
    expect(picked.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    const keeper = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const torch = keeper?.items.find((item) => item.name === "测试火把");

    expect(torch?.seq).toBe(torchBefore?.seq);
    expect(maxSeq(after)).toBe(maxSeq(before));
    expect(
      after.world.stages.flatMap((stage) => stage.anchors.flatMap((anchor) => anchor.items)),
    ).toHaveLength(0);
    const seqs = entityRows(after).map((row) => row.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
  });
});
