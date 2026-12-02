import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { eq } from "drizzle-orm";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorConditions } from "../src/db/schema";
import { createGame, getGameState } from "../src/game";
import {
  ALIVE_CONDITION_KEY,
  type ConditionInput,
  recordConditions,
} from "../src/game/persistence/conditions";
import { DEMO_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 情景条件是外观锁定公式的第四个输入：活着是空条件，死亡记姿态 / 表面 / 结构。
 * 它 append-only，每个 actor 同时只有一条当前行；同 key 不重复写。
 */
describe.skipIf(!testDatabaseUrl)("actor conditions", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDemoData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  function conditionInput(overrides: Partial<ConditionInput> = {}): ConditionInput {
    return {
      task: "death",
      form: "人类:瘦削，手腕有旧绳痕。",
      cause: "strike",
      memoryCursor: "12:34",
      contentVersion: "test",
      model: null,
      ...overrides,
    };
  }

  it("seeds exactly one empty, alive condition per actor", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "条件开局测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);

    expect(actors).toHaveLength(TEST_WORLD.actors.length);
    for (const actor of actors) {
      expect(actor.conditions.life).toBe("alive");
      expect(actor.conditions.cause).toBeNull();
      expect(actor.conditions.posture).toBeNull();
      expect(actor.conditions.surface).toBeNull();
      expect(actor.conditions.structure).toBeNull();

      const rows = await handle.db
        .select()
        .from(actorConditions)
        .where(eq(actorConditions.actorId, actor.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(actor.conditions.id);
      expect(rows[0]?.key).toBe(ALIVE_CONDITION_KEY);
      expect(rows[0]?.source).toBe("seed");
    }
  });

  it("does not append a row when the same key is still current", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "条件去重测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages.flatMap((stage) => stage.actors)[0];
    if (!actor) {
      throw new Error("缺少 actor");
    }

    const id = await handle.db.transaction(async (tx) =>
      recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        key: ALIVE_CONDITION_KEY,
        life: "alive",
        cause: null,
        posture: null,
        surface: null,
        structure: null,
        source: "seed",
        input: conditionInput({ task: "seed" }),
        now: new Date(),
      }),
    );

    expect(id).toBe(actor.conditions.id);
    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, actor.id));
    expect(rows).toHaveLength(1);
  });

  it("appends a dead condition and keeps only one current row", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "条件死亡测试局",
      world: TEST_WORLD,
    });
    const before = await getGameState(handle.db, created.game.slug);
    const actor = before.world.stages.flatMap((stage) => stage.actors)[0];
    if (!actor) {
      throw new Error("缺少 actor");
    }

    const now = new Date();
    await handle.db.transaction(async (tx) => {
      await recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        key: "dead:strike:12:34",
        life: "dead",
        cause: "strike",
        posture: "侧卧，一只手压在身下。",
        surface: "皮肤失去血色。",
        structure: "胸口塌陷。",
        source: "runtime",
        input: conditionInput(),
        now,
      });
    });

    const after = await getGameState(handle.db, created.game.slug);
    const reloaded = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.id === actor.id);
    expect(reloaded?.conditions.life).toBe("dead");
    expect(reloaded?.conditions.cause).toBe("strike");
    expect(reloaded?.conditions.posture).toBe("侧卧，一只手压在身下。");
    expect(reloaded?.conditions.surface).toBe("皮肤失去血色。");
    expect(reloaded?.conditions.structure).toBe("胸口塌陷。");
    expect(reloaded?.conditions.id).not.toBe(actor.conditions.id);

    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, actor.id));
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.supersededAt === null)).toHaveLength(1);
  });

  it("reactivates an existing key instead of appending a duplicate", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "条件回游测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages.flatMap((stage) => stage.actors)[0];
    if (!actor) {
      throw new Error("缺少 actor");
    }
    const aliveId = actor.conditions.id;

    const now = new Date();
    await handle.db.transaction(async (tx) => {
      await recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        key: "dead:strike:1:2",
        life: "dead",
        cause: "strike",
        posture: "侧卧。",
        surface: null,
        structure: null,
        source: "runtime",
        input: conditionInput(),
        now,
      });
    });
    const revivedId = await handle.db.transaction(async (tx) =>
      recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        key: ALIVE_CONDITION_KEY,
        life: "alive",
        cause: null,
        posture: null,
        surface: null,
        structure: null,
        source: "seed",
        input: conditionInput({ task: "seed", cause: null }),
        now,
      }),
    );

    expect(revivedId).toBe(aliveId);
    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, actor.id));
    expect(rows).toHaveLength(2);
    const current = rows.filter((row) => row.supersededAt === null);
    expect(current).toHaveLength(1);
    expect(current[0]?.id).toBe(aliveId);
  });
});
