/**
 * 角色控制绑定：一个玩家在一局里只绑一位。
 *
 * 需要 TEST_DATABASE_URL；未配置时整组跳过。
 */

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorControls, games } from "../src/db/schema";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { isPlayerControlled, takeActorControl } from "../src/game/persistence/actor-controls";
import { getGameMeta } from "../src/game/persistence/games";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const SLUG = `control-test-${Date.now()}`;

describe.skipIf(!testDatabaseUrl)("角色控制绑定", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
    await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      slug: SLUG,
      name: "角色控制绑定用例局",
      world: TEST_WORLD,
    });
  });

  afterAll(async () => {
    if (handle) {
      await handle.db.delete(games).where(eq(games.slug, SLUG));
      await handle.pool.end();
    }
  });

  async function actorIdOf(name: string): Promise<string> {
    const state = await getGameState(handle.db, SLUG);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === name);
    if (!actor) {
      throw new Error(`找不到 actor: ${name}`);
    }
    return actor.id;
  }

  it("绑第二个 actor 就放开第一个：同一局只有一条绑定", async () => {
    const meta = await getGameMeta(handle.db, SLUG);
    const [first, second] = [await actorIdOf("守烬人"), await actorIdOf("缄默抄经人")];

    await takeActorControl(handle.db, SLUG, "守烬人");
    expect(await isPlayerControlled(handle.db, meta.id, first)).toBe(true);

    await takeActorControl(handle.db, SLUG, "缄默抄经人");
    // 新绑定生效，旧的回到 agent 控制。
    expect(await isPlayerControlled(handle.db, meta.id, second)).toBe(true);
    expect(await isPlayerControlled(handle.db, meta.id, first)).toBe(false);

    const rows = await handle.db
      .select({ actorId: actorControls.actorId })
      .from(actorControls)
      .where(and(eq(actorControls.gameId, meta.id), eq(actorControls.playerId, meta.playerId)));
    expect(rows).toEqual([{ actorId: second }]);
  });

  it("结构上也守得住：绕过写入侧硬塞第二条绑定会被唯一索引拒掉", async () => {
    const meta = await getGameMeta(handle.db, SLUG);
    await takeActorControl(handle.db, SLUG, "缄默抄经人");
    const other = await actorIdOf("守烬人");
    // 直接插一行，不走 bindActorControl：证明的是索引。
    await expect(
      handle.db.insert(actorControls).values({
        actorId: other,
        gameId: meta.id,
        playerId: meta.playerId,
      }),
    ).rejects.toThrow();
  });
});
