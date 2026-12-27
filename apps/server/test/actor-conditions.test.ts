import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { eq } from "drizzle-orm";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorConditions } from "../src/db/schema";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { recordConditions } from "../src/game/persistence/conditions";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 情景条件是外观锁定公式的第四个输入：只有一段文字，只由尸体收尾写下，
 * 活着的人一条都没有。它 append-only，每个 actor 同时只有一条当前行。
 */
describe.skipIf(!testDatabaseUrl)("actor conditions", () => {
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

  async function firstActorOf(name: string) {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages.flatMap((stage) => stage.actors)[0];
    if (!actor) {
      throw new Error("缺少 actor");
    }
    return { created, actor };
  }

  it("starts every actor without a condition row", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "条件开局测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);

    expect(actors).toHaveLength(TEST_WORLD.actors.length);
    for (const actor of actors) {
      // 活着的人没有条件行，不是空行。
      expect(actor.conditions).toBeNull();
      const rows = await handle.db
        .select()
        .from(actorConditions)
        .where(eq(actorConditions.actorId, actor.id));
      expect(rows).toHaveLength(0);
    }
  });

  it("appends a new current row and supersedes the old one", async () => {
    const { created, actor } = await firstActorOf("条件死亡测试局");

    const now = new Date();
    await handle.db.transaction(async (tx) => {
      await recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        text: "侧卧，一只手压在身下，皮肤失去血色。",
        source: "runtime",
        now,
      });
    });

    const after = await getGameState(handle.db, created.game.slug);
    const reloaded = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.id === actor.id);
    expect(reloaded?.conditions?.text).toBe("侧卧，一只手压在身下，皮肤失去血色。");

    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, actor.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.supersededAt).toBeNull();
    expect(rows[0]?.source).toBe("runtime");

    // 第二段与之不同的文字：追加一行，旧行只写 `superseded_at`。
    await handle.db.transaction(async (tx) => {
      await recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        text: "仰面倒在石阶上，肋侧的轮廓塌下去一块。",
        source: "runtime",
        now: new Date(now.getTime() + 1000),
      });
    });

    const history = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, actor.id));
    expect(history).toHaveLength(2);
    const current = history.filter((row) => row.supersededAt === null);
    expect(current).toHaveLength(1);
    expect(current[0]?.text).toBe("仰面倒在石阶上，肋侧的轮廓塌下去一块。");
  });

  it("does not append a row when the text is still current", async () => {
    const { created, actor } = await firstActorOf("条件去重测试局");
    const text = "仰面倒在石阶上，斗篷边缘烧焦。";

    const first = await handle.db.transaction(async (tx) =>
      recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        text,
        source: "runtime",
        now: new Date(),
      }),
    );
    const again = await handle.db.transaction(async (tx) =>
      recordConditions(tx, {
        gameId: created.game.id,
        actorId: actor.id,
        text,
        source: "runtime",
        now: new Date(),
      }),
    );

    expect(again).toBe(first);
    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, actor.id));
    expect(rows).toHaveLength(1);
  });
});
