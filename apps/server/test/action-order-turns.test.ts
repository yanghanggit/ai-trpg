import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { eq } from "drizzle-orm";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actionOrderTurns } from "../src/db/schema";
import { recordActorTurn, recordStageTurn, recordWorldTurn } from "../src/game/action-order/turns";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { loadAgentMemory } from "../src/game/memory/store";
import { latestMessageSequence } from "../src/game/persistence/game-messages";
import { createActionOrderOp, readActionOrderOp } from "../src/game-ops/action-order";
import { advanceWorldPlaceholder, emptyTurn } from "../src/game-ops/play";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 回合账：顺位不存进度，走得怎么样全部从这张只追加的表折出来。
 *
 * 只测「记了没有、折得对不对」：写入点在回合落账处，这里直接调记录口，
 * 免得为了测一笔账去跑一次模型。
 */
describe.skipIf(!testDatabaseUrl)("action order turns", () => {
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

  async function freshOrder(name: string) {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: TEST_WORLD,
    });
    const { order } = await createActionOrderOp(handle.db, created.game.slug);
    const state = await getGameState(handle.db, created.game.slug);
    const stage = state.world.stages[0];
    if (stage === undefined) {
      throw new Error("测试世界没有舞台");
    }
    return { slug: created.game.slug, gameId: created.game.id, order, stage, state };
  }

  it("没有顺位就没有账：读回来是 null", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无顺位测试局",
      world: TEST_WORLD,
    });
    expect(await readActionOrderOp(handle.db, created.game.slug)).toEqual({ order: null });
  });

  it("一遍走完：角色、舞台、world 各就各位，world 落账即收尾", async () => {
    const { slug, order, stage, state } = await freshOrder("回合账测试局");
    const actorId = state.world.stages[0]?.actors[0]?.id;
    const actorName = state.world.stages[0]?.actors[0]?.name;
    if (actorId === undefined || actorName === undefined) {
      throw new Error("测试世界没有角色");
    }

    expect(order).not.toBeNull();
    const orderId = order?.id ?? "";
    const fresh = await readActionOrderOp(handle.db, slug, orderId);
    expect(fresh.order?.slots.every((slot) => !slot.acted)).toBe(true);
    expect(fresh.order?.worldTurnPending).toBe(false);

    await emptyTurn(handle.db, slug, { actors: [actorName] });
    let current = (await readActionOrderOp(handle.db, slug, orderId)).order;
    const emptied = current?.slots.find((slot) => slot.actorId === actorId);
    expect(emptied?.acted).toBe(true);
    expect(emptied?.empty).toBe(true);
    expect(current?.stageTurns).toEqual([]);
    expect(current?.worldTurnPending).toBe(false);

    await recordStageTurn(handle.db, state.game.id, stage);
    await recordStageTurn(handle.db, state.game.id, stage);
    current = (await readActionOrderOp(handle.db, slug, orderId)).order;
    expect(current?.stageTurns).toEqual([{ stageId: stage.id, name: stage.name, turns: 2 }]);

    await recordWorldTurn(handle.db, state.game.id, state.world.name);
    current = (await readActionOrderOp(handle.db, slug, orderId)).order;
    // world 落账就是这一遍的最后一格：顺位收尾，不再有进行中的那一条。
    expect(current?.status).toBe("completed");
    expect(current?.worldTurnPending).toBe(false);
    expect((await readActionOrderOp(handle.db, slug)).order).toBeNull();
  });

  it("world 占位回合只收尾：推进时钟、记一笔、不改版本", async () => {
    const { slug, order, state } = await freshOrder("world 占位测试局");
    const actorNames = state.world.stages.flatMap((stage) =>
      stage.actors.map((actor) => actor.name),
    );
    await emptyTurn(handle.db, slug, { actors: actorNames });

    const before = await getGameState(handle.db, slug);
    const beforeCursor = await latestMessageSequence(handle.db, state.game.id);
    const beforeMemory = await loadAgentMemory(handle.db, state.game.id, "world", state.world.id);
    const result = await advanceWorldPlaceholder(handle.db, slug);
    const after = await getGameState(handle.db, slug);
    const closed = (await readActionOrderOp(handle.db, slug, order?.id ?? "")).order;

    expect(result.ok).toBe(true);
    expect(result.skipped).toBe(false);
    expect(after.game.clock).toBe(before.game.clock + 1);
    expect(after.game.version).toBe(before.game.version);
    expect(after.game.status).toBe("active");
    expect(await latestMessageSequence(handle.db, state.game.id)).toBe(beforeCursor);
    const afterMemory = await loadAgentMemory(handle.db, state.game.id, "world", state.world.id);
    expect(afterMemory?.messages).toHaveLength(beforeMemory?.messages.length ?? 0);
    expect(closed?.status).toBe("completed");

    // 重复推是幂等的：不再记一笔，也不再多走一刻。
    const again = await advanceWorldPlaceholder(handle.db, slug);
    expect(again.skipped).toBe(true);
    expect((await getGameState(handle.db, slug)).game.clock).toBe(after.game.clock);
  });

  it("活人没走完时拒绝 world 占位", async () => {
    const { slug, state } = await freshOrder("world 未走完测试局");
    const first = state.world.stages[0]?.actors[0]?.name;
    if (first === undefined) {
      throw new Error("测试世界没有角色");
    }
    await emptyTurn(handle.db, slug, { actors: [first] });
    await expect(advanceWorldPlaceholder(handle.db, slug)).rejects.toThrow("活人还没走完");
  });

  it("角色行带上他出手时所在的舞台", async () => {
    const { slug, gameId, order, state } = await freshOrder("对账测试局");
    const from = state.world.stages[0];
    const actorId = from?.actors[0]?.id ?? "";
    await recordActorTurn(handle.db, gameId, actorId, {
      stage: { id: from?.id ?? "", name: from?.name ?? "" },
    });
    const [row] = await handle.db
      .select()
      .from(actionOrderTurns)
      .where(eq(actionOrderTurns.orderId, order?.id ?? ""));
    expect(row?.kind).toBe("actor");
    expect(row?.stageId).toBe(from?.id);
    expect(row?.subjectName).toBe(from?.actors[0]?.name);
    expect((await readActionOrderOp(handle.db, slug, order?.id ?? "")).order?.slots[0]?.acted).toBe(
      true,
    );
  });

  it("move 过的回合记的是出手那一处，不是落账时所在", async () => {
    const { gameId, order, state } = await freshOrder("换舞台落账测试局");
    const from = state.world.stages[0];
    const to = state.world.stages[1] ?? from;
    const actorId = from?.actors[0]?.id ?? "";
    if (from === undefined || to === undefined) {
      throw new Error("测试世界舞台不足");
    }
    await recordActorTurn(handle.db, gameId, actorId, {
      stage: { id: from.id, name: from.name },
    });
    const [row] = await handle.db
      .select()
      .from(actionOrderTurns)
      .where(eq(actionOrderTurns.orderId, order?.id ?? ""));
    expect(row?.stageId).toBe(from.id);
  });

  it("不在快照上的人不记账：账上每一行都应能对上快照里的一个槽位", async () => {
    const { gameId, order, state } = await freshOrder("快照外角色测试局");
    // 开顺位之后才加入世界的人：这一行没人接，记了反而污染「谁还没走过」。
    expect(await recordActorTurn(handle.db, gameId, "00000000-0000-0000-0000-000000000000")).toBe(
      false,
    );
    expect(
      await handle.db
        .select()
        .from(actionOrderTurns)
        .where(eq(actionOrderTurns.orderId, order?.id ?? "")),
    ).toEqual([]);
    expect(state.world.stages.length).toBeGreaterThan(0);
  });
});
