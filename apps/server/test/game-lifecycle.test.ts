import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  actionOrderEntries,
  actionOrders,
  actorControls,
  actors,
  agentMemories,
  dialogueBlocks,
  gameMessages,
  gamePlayers,
  games,
  worlds,
} from "../src/db/schema";
import { allActors, closeGame, createGame, getGameStateSlice, listGameMessages } from "../src/game";
import { closeGameOp, createActionOrderOp, deleteGameOp } from "../src/game-ops";
import { ADMIN_USER, DEMO_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

/** 一局的直接子表：删局之后这些都该没有行，靠外键级联而不是业务代码。 */
const GAME_SCOPED = [
  { table: worlds, column: worlds.gameId },
  { table: gamePlayers, column: gamePlayers.gameId },
  { table: gameMessages, column: gameMessages.gameId },
  { table: actionOrders, column: actionOrders.gameId },
  { table: actorControls, column: actorControls.gameId },
  { table: agentMemories, column: agentMemories.gameId },
  { table: dialogueBlocks, column: dialogueBlocks.gameId },
];

describe.skipIf(!testDatabaseUrl)("game lifecycle", () => {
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

  async function freshGame(name: string) {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name,
      world: TEST_WORLD,
    });
    return created.game;
  }

  it("运维关闭：翻状态、记录原因，对玩家静默", async () => {
    const game = await freshGame("关闭一局用例局");
    const beforeMessages = await listGameMessages(handle.db, game.id);

    const closed = await closeGameOp(handle.db, game.slug, {
      reason: "测试环境回收",
      closedBy: ADMIN_USER.username,
    });
    expect(closed).toEqual({ closed: true });

    const row = async () => (await handle.db.select().from(games).where(eq(games.id, game.id)))[0];
    expect(await row()).toMatchObject({
      status: "closed",
      closedBy: ADMIN_USER.username,
      closeReason: "测试环境回收",
    });
    expect((await row())?.closedAt).not.toBeNull();

    // 关闭是一次写入：客户端据此重读，不能停在旧版本上。
    expect((await row())?.version).toBeGreaterThan(game.version);

    // 完全静默：不写公共事件。
    expect(await listGameMessages(handle.db, game.id)).toEqual(beforeMessages);

    // 再关闭是收敛：不报错、不覆盖第一次的原因。
    expect(
      await closeGameOp(handle.db, game.slug, {
        reason: "另一个原因",
        closedBy: ADMIN_USER.username,
      }),
    ).toEqual({ closed: false });
    expect(await row()).toMatchObject({
      status: "closed",
      closeReason: "测试环境回收",
    });
    expect(await listGameMessages(handle.db, game.id)).toEqual(beforeMessages);
  });

  it("关闭原因与关闭人都不能为空", async () => {
    const game = await freshGame("关闭空原因用例局");
    await expect(
      closeGame(handle.db, game.id, { reason: "  ", closedBy: ADMIN_USER.username }),
    ).rejects.toThrow("关闭原因不能为空");
    await expect(closeGame(handle.db, game.id, { reason: "回收", closedBy: "  " })).rejects.toThrow(
      "关闭人不能为空",
    );
    await expect(
      closeGame(handle.db, "00000000-0000-4000-8000-0000000000ff", {
        reason: "不存在",
        closedBy: ADMIN_USER.username,
      }),
    ).rejects.toThrow("游戏不存在");
  });

  it("删局：一条级联清干净，读回就是不存在", async () => {
    const game = await freshGame("删除一局用例局");
    // 先记下这一局的 actor：它们挂在舞台、舞台挂在 world 上，两跳都该跟着没。
    const actorIds = allActors(await getGameStateSlice(handle.db, game.slug)).map(
      ({ actor }) => actor.id,
    );
    expect(actorIds.length).toBeGreaterThan(0);
    const { order } = await createActionOrderOp(handle.db, game.slug);
    expect(order.entries.length).toBeGreaterThan(0);
    await closeGameOp(handle.db, game.slug, {
      reason: "删掉了",
      closedBy: ADMIN_USER.username,
    });

    await expect(deleteGameOp(handle.db, game.slug)).resolves.toEqual({
      deleted: game.id,
      slug: game.slug,
    });

    for (const { table, column } of GAME_SCOPED) {
      expect(await handle.db.select().from(table).where(eq(column, game.id))).toEqual([]);
    }
    // actor 挂在舞台、舞台挂在 world 上：两级都断了，它们也就没有落脚处。
    for (const actorId of actorIds) {
      expect(await handle.db.select().from(actors).where(eq(actors.id, actorId))).toEqual([]);
    }
    // 顺位条目随顺位一起没，不需要单独删。
    expect(
      await handle.db
        .select()
        .from(actionOrderEntries)
        .where(eq(actionOrderEntries.orderId, order.id)),
    ).toEqual([]);

    await expect(deleteGameOp(handle.db, game.slug)).rejects.toThrow("游戏不存在");
  });
});
