import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { stagePassages } from "../src/db/schema";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import {
  isPassageOpen,
  isPassageSealed,
  listDirectedPassages,
  openPassage,
  resolveDirectedPassage,
} from "../src/game/persistence/edges";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("directed passages", () => {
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

  async function freshGame(name: string) {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const gate = state.world.stages.find((stage) => stage.key === "gate");
    const nave = state.world.stages.find((stage) => stage.key === "nave");
    if (!gate || !nave) {
      throw new Error("缺少测试舞台");
    }
    return { created, state, gate, nave };
  }

  it("resolves each direction to its own local anchor", async () => {
    const { state, gate, nave } = await freshGame("定向通道双向测试局");

    const forward = await listDirectedPassages(handle.db, state.world.id, gate.id, nave.id);
    expect(forward).toEqual([
      expect.objectContaining({
        fromStageId: gate.id,
        toStageId: nave.id,
        fromAnchorKey: "latch",
        toAnchorKey: "arch",
        state: "open",
      }),
    ]);

    const backward = await listDirectedPassages(handle.db, state.world.id, nave.id, gate.id);
    expect(backward).toEqual([
      expect.objectContaining({
        fromAnchorKey: "arch",
        toAnchorKey: "latch",
        state: "open",
      }),
    ]);

    expect(await resolveDirectedPassage(handle.db, state.world.id, gate.id, nave.id)).toMatchObject(
      { kind: "found", passage: { fromAnchorKey: "latch" } },
    );
    // 对端锚点不是本端出口：按出口名解析时不能把「拱门」当成门廊的门。
    expect(
      await resolveDirectedPassage(handle.db, state.world.id, gate.id, nave.id, "arch"),
    ).toEqual({ kind: "none" });
  });

  it("stops guessing when more than one directed passage exists", async () => {
    const { state, gate, nave } = await freshGame("定向通道歧义测试局");
    // 内容层拒绝同一对舞台的多条通道；这里直接写库，验证持久层不随机选一条。
    await handle.db.insert(stagePassages).values({
      id: randomUUID(),
      worldId: state.world.id,
      fromStageId: nave.id,
      toStageId: gate.id,
      fromAnchorKey: "arch",
      toAnchorKey: "side-door",
      forward: "open",
      backward: "open",
    });

    const passages = await listDirectedPassages(handle.db, state.world.id, gate.id, nave.id);
    expect(passages.map((passage) => passage.fromAnchorKey)).toEqual(["latch", "side-door"]);

    expect(await resolveDirectedPassage(handle.db, state.world.id, gate.id, nave.id)).toEqual({
      kind: "ambiguous",
      passages,
    });
    // 给对出口就唯一：两端各有自己的锚点，互不顶替。
    expect(
      await resolveDirectedPassage(handle.db, state.world.id, gate.id, nave.id, "latch"),
    ).toMatchObject({ kind: "found", passage: { fromAnchorKey: "latch" } });
    expect(
      await resolveDirectedPassage(handle.db, state.world.id, gate.id, nave.id, "side-door"),
    ).toMatchObject({ kind: "found", passage: { fromAnchorKey: "side-door" } });
  });

  it("opens only the requested sealed direction and reports the local anchor", async () => {
    const { state, gate, nave } = await freshGame("定向通道开门测试局");
    const [passage] = await listDirectedPassages(handle.db, state.world.id, gate.id, nave.id);
    if (!passage) {
      throw new Error("缺少通道");
    }
    await handle.db
      .update(stagePassages)
      .set({ forward: "sealed" })
      .where(eq(stagePassages.id, passage.id));

    expect(await isPassageSealed(handle.db, state.world.id, gate.id, nave.id)).toBe(true);
    expect(await isPassageOpen(handle.db, state.world.id, gate.id, nave.id)).toBe(false);
    expect(await resolveDirectedPassage(handle.db, state.world.id, gate.id, nave.id)).toMatchObject(
      { kind: "found", passage: { state: "sealed" } },
    );

    // 对端出口打不开这个方向。
    expect(await openPassage(handle.db, state.world.id, gate.id, nave.id, "arch")).toBeUndefined();
    expect(await openPassage(handle.db, state.world.id, gate.id, nave.id, "latch")).toEqual({
      anchorKey: "latch",
    });

    expect(await isPassageSealed(handle.db, state.world.id, gate.id, nave.id)).toBe(false);
    expect(await isPassageOpen(handle.db, state.world.id, gate.id, nave.id)).toBe(true);
  });
});
