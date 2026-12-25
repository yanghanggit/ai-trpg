import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { toStats } from "@ai-trpg/engine/stats";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorItems, dropBagItems, globalNames } from "../src/db/schema";
import { createGame } from "../src/game";
import {
  assertGameNamesUnique,
  claimGlobalName,
  collectGameNameEntries,
  findGlobalNameConflict,
} from "../src/game/name-integrity";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("name integrity (db)", () => {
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

  it("registers every global name at creation", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "名字注册表测试局",
      world: TEST_WORLD,
    });
    const rows = await handle.db
      .select()
      .from(globalNames)
      .where(eq(globalNames.gameId, created.game.id));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.normalizedName === "守烬人" && row.kind === "actor")).toBe(true);
    expect(rows.some((row) => row.normalizedName === "灰烬门廊" && row.kind === "stage")).toBe(
      true,
    );
    expect((await collectGameNameEntries(handle.db, created.game.id)).length).toBeGreaterThan(0);
  });

  it("lets one status definition keep its name and rejects a second definition", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "状态名字测试局",
      world: TEST_WORLD,
    });
    const first = await claimGlobalName(handle.db, {
      gameId: created.game.id,
      kind: "statusEffect",
      name: "淋湿",
      definitionKey: "status:drenched",
    });
    expect(first.status).toBe("claimed");
    const again = await claimGlobalName(handle.db, {
      gameId: created.game.id,
      kind: "statusEffect",
      name: "淋湿",
      definitionKey: "status:drenched",
    });
    expect(again.status).toBe("existing");
    await expect(
      claimGlobalName(handle.db, {
        gameId: created.game.id,
        kind: "statusEffect",
        name: "淋湿",
        definitionKey: "status:soaked",
      }),
    ).rejects.toThrow(/名字重复: 淋湿/);
  });

  it("rejects a new global name that is already occupied", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "全局占名测试局",
      world: TEST_WORLD,
    });
    await expect(
      claimGlobalName(handle.db, {
        gameId: created.game.id,
        kind: "stage",
        name: "守烬人",
        definitionKey: "stage:new",
      }),
    ).rejects.toThrow(/名字重复: 守烬人/);
  });

  it("rejects a new global name that shadows an item", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "道具反向遮蔽测试局",
      world: TEST_WORLD,
    });
    await expect(
      claimGlobalName(handle.db, {
        gameId: created.game.id,
        kind: "actor",
        name: "裂齿短刃",
        definitionKey: "actor:new",
      }),
    ).rejects.toThrow(/名字重复: 裂齿短刃（道具 已占用）/);
  });

  it("finds an item that shadows a global name when auditing the database", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "建局断言测试局",
      world: TEST_WORLD,
    });
    const keeper = (await collectGameNameEntries(handle.db, created.game.id)).find(
      (entry) => entry.kind === "actor" && entry.name === "守烬人",
    );
    if (!keeper?.entityId) {
      throw new Error("测试世界缺少守烬人");
    }
    await handle.db.insert(actorItems).values({
      id: crypto.randomUUID(),
      actorId: keeper.entityId,
      name: "守烬人",
      description: "直接写进库的同名道具。",
      kind: "valuable",
      stats: toStats({}),
      affixes: {},
      actions: [],
    });
    await expect(assertGameNamesUnique(handle.db, created.game.id)).rejects.toThrow(
      /道具名不能与角色/,
    );
  });

  it("rejects duplicate item names with different keys when auditing the database", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "道具名重复审计测试局",
      world: TEST_WORLD,
    });
    const keeper = (await collectGameNameEntries(handle.db, created.game.id)).find(
      (entry) => entry.kind === "actor" && entry.name === "守烬人",
    );
    if (!keeper?.entityId) {
      throw new Error("测试世界缺少守烬人");
    }
    await handle.db.insert(actorItems).values({
      id: crypto.randomUUID(),
      actorId: keeper.entityId,
      key: "other-blade",
      name: "裂齿短刃",
      description: "与原有短刃异 key 但同名。",
      kind: "weapon",
      stats: toStats({ damage: 1 }),
      affixes: {},
      actions: [],
    });
    await expect(assertGameNamesUnique(handle.db, created.game.id)).rejects.toThrow(
      /名字重复: 裂齿短刃（道具）/,
    );
  });

  it("audits item names in the drop bag too", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "掉落背包名字审计测试局",
      world: TEST_WORLD,
    });
    const keeper = (await collectGameNameEntries(handle.db, created.game.id)).find(
      (entry) => entry.kind === "actor" && entry.name === "守烬人",
    );
    if (!keeper?.entityId) {
      throw new Error("测试世界缺少守烬人");
    }
    await handle.db.insert(dropBagItems).values({
      id: crypto.randomUUID(),
      actorId: keeper.entityId,
      key: "shadow-token",
      name: "守烬人",
      description: "直接写进掉落背包的同名道具。",
      kind: "valuable",
      stats: toStats({}),
      affixes: {},
      actions: [],
    });
    await expect(assertGameNamesUnique(handle.db, created.game.id)).rejects.toThrow(
      /道具名不能与角色/,
    );
  });

  it("lets item creation check the global namespace without reserving the name", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "道具遮蔽测试局",
      world: TEST_WORLD,
    });
    expect(await findGlobalNameConflict(handle.db, created.game.id, "守烬人")).toBeDefined();
    expect(await findGlobalNameConflict(handle.db, created.game.id, "测试火把")).toBeUndefined();
  });
});
