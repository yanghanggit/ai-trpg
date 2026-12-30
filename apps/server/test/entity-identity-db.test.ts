import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { toStats } from "@ai-trpg/engine/stats";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  actorIdentities,
  actorItems,
  affixIdentities,
  gateIdentities,
  itemIdentities,
  stageIdentities,
  statusEffectIdentities,
  worldIdentities,
  zoneIdentities,
} from "../src/db/schema";
import { createGame } from "../src/game/create-game";
import { collectGameIdentityEntries } from "../src/game/entity-identity/game";
import {
  assertGameIdentitiesUnique,
  claimIdentity,
  recordItemIdentity,
} from "../src/game/entity-identity/registry";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("entity identity (db)", () => {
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

  it("registers every non-item definition in its own identity table", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "身份表测试局",
      world: TEST_WORLD,
    });
    const gameId = created.game.id;
    const [worldRows, stageRows, gateRows, zoneRows, actorRows, affixRows, statusRows, itemRows] =
      await Promise.all([
        handle.db.select().from(worldIdentities).where(eq(worldIdentities.gameId, gameId)),
        handle.db.select().from(stageIdentities).where(eq(stageIdentities.gameId, gameId)),
        handle.db.select().from(gateIdentities).where(eq(gateIdentities.gameId, gameId)),
        handle.db.select().from(zoneIdentities).where(eq(zoneIdentities.gameId, gameId)),
        handle.db.select().from(actorIdentities).where(eq(actorIdentities.gameId, gameId)),
        handle.db.select().from(affixIdentities).where(eq(affixIdentities.gameId, gameId)),
        handle.db
          .select()
          .from(statusEffectIdentities)
          .where(eq(statusEffectIdentities.gameId, gameId)),
        handle.db.select().from(itemIdentities).where(eq(itemIdentities.gameId, gameId)),
      ]);
    expect(worldRows).toHaveLength(1);
    expect(stageRows).toHaveLength(2);
    expect(gateRows).toHaveLength(2);
    expect(gateRows.map((row) => [row.scope, row.key, row.name]).sort()).toEqual([
      ["gate", "gate/latch", "门闩"],
      ["nave", "nave/arch", "拱门"],
    ]);
    expect(zoneRows).toHaveLength(2);
    expect(zoneRows.map((row) => [row.scope, row.key, row.name]).sort()).toEqual([
      ["gate", "gate/latch", "门闩"],
      ["nave", "nave/arch", "拱门"],
    ]);
    expect(actorRows).toHaveLength(3);
    expect(affixRows).toHaveLength(2);
    expect(statusRows).toHaveLength(0);
    expect(itemRows).toHaveLength(4);
    expect(itemRows.some((row) => row.key === "cracked-blade")).toBe(true);
    expect((await collectGameIdentityEntries(handle.db, gameId)).length).toBeGreaterThan(0);
  });

  it("accepts the same local gate key and name on different stages", async () => {
    const basePassage = TEST_WORLD.passages[0];
    if (!basePassage) {
      throw new Error("测试世界缺少通道");
    }
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "nave" ? { ...stage, gates: [{ key: "latch", name: "门闩" }] } : stage,
      ),
      passages: [{ ...basePassage, toGate: "latch" }],
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "通路身份作用域测试局",
      world,
    });
    const rows = await handle.db
      .select()
      .from(gateIdentities)
      .where(eq(gateIdentities.gameId, created.game.id));
    expect(rows.map((row) => [row.scope, row.key, row.name]).sort()).toEqual([
      ["gate", "gate/latch", "门闩"],
      ["nave", "nave/latch", "门闩"],
    ]);
  });

  it("rejects the same name within one kind and allows it across kinds", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "同类判重测试局",
      world: TEST_WORLD,
    });
    const gameId = created.game.id;
    await expect(
      claimIdentity(handle.db, {
        gameId,
        kind: "stage",
        key: "new-stage",
        name: "灰烬门廊",
      }),
    ).rejects.toThrow(/名字重复: 灰烬门廊（舞台 已占用）/);

    const crossKind = await claimIdentity(handle.db, {
      gameId,
      kind: "stage",
      key: "keeper-stage",
      name: "守烬人",
    });
    expect(crossKind.status).toBe("claimed");
  });

  it("scopes zone and gate names by stage while keeping path keys global", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "区域身份作用域测试局",
      world: TEST_WORLD,
    });
    const gameId = created.game.id;
    const otherStage = await claimIdentity(handle.db, {
      gameId,
      kind: "zone",
      scope: "other-stage",
      key: "other-stage/latch",
      name: "门闩",
    });
    expect(otherStage.status).toBe("claimed");
    await expect(
      claimIdentity(handle.db, {
        gameId,
        kind: "zone",
        scope: "gate",
        key: "gate/another-latch",
        name: "门闩",
      }),
    ).rejects.toThrow(/名字重复: 门闩（区域 已占用）/);
    await expect(
      claimIdentity(handle.db, { gameId, kind: "zone", key: "no-scope/zone", name: "无作用域" }),
    ).rejects.toThrow(/所属舞台作用域/);

    const otherGate = await claimIdentity(handle.db, {
      gameId,
      kind: "gate",
      scope: "other-stage",
      key: "other-stage/latch",
      name: "门闩",
    });
    expect(otherGate.status).toBe("claimed");
    await expect(
      claimIdentity(handle.db, {
        gameId,
        kind: "gate",
        scope: "gate",
        key: "gate/another-latch",
        name: "门闩",
      }),
    ).rejects.toThrow(/名字重复: 门闩（通路 已占用）/);
    await expect(
      claimIdentity(handle.db, { gameId, kind: "gate", key: "no-scope/gate", name: "无作用域" }),
    ).rejects.toThrow(/所属舞台作用域/);
  });

  it("keeps one key frozen to one name and lets the same definition repeat", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "状态身份测试局",
      world: TEST_WORLD,
    });
    const gameId = created.game.id;
    const first = await claimIdentity(handle.db, {
      gameId,
      kind: "statusEffect",
      key: "drenched",
      name: "淋湿",
    });
    expect(first.status).toBe("claimed");
    const again = await claimIdentity(handle.db, {
      gameId,
      kind: "statusEffect",
      key: "drenched",
      name: "淋湿",
    });
    expect(again.status).toBe("existing");
    await expect(
      claimIdentity(handle.db, {
        gameId,
        kind: "statusEffect",
        key: "drenched",
        name: "干渴",
      }),
    ).rejects.toThrow(/同一定义不能再用/);
    await expect(
      claimIdentity(handle.db, {
        gameId,
        kind: "statusEffect",
        key: "soaked",
        name: "淋湿",
      }),
    ).rejects.toThrow(/名字重复: 淋湿/);
  });

  it("records item identities without dedup or blocking", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "道具身份记录测试局",
      world: TEST_WORLD,
    });
    const gameId = created.game.id;
    const before = (
      await handle.db.select().from(itemIdentities).where(eq(itemIdentities.gameId, gameId))
    ).length;
    await recordItemIdentity(handle.db, { gameId, key: "cracked-blade", name: "裂齿短刃" });
    await recordItemIdentity(handle.db, { gameId, key: "cracked-blade", name: "裂齿短刃" });
    await recordItemIdentity(handle.db, { gameId, key: "another-blade", name: "裂齿短刃" });
    await recordItemIdentity(handle.db, { gameId, key: "shadow-name", name: "守烬人" });
    const rows = await handle.db
      .select()
      .from(itemIdentities)
      .where(eq(itemIdentities.gameId, gameId));
    expect(rows).toHaveLength(before + 4);
    await expect(assertGameIdentitiesUnique(handle.db, gameId)).resolves.toBeUndefined();
  });

  it("records component item definitions and their affixes in identity tables", async () => {
    const componentBlade = {
      key: "bone-blade",
      name: "骨刃",
      look: "一截磨尖的腿骨。",
      kind: "weapon" as const,
      count: 1,
      actions: ["strike" as const],
      affixes: {
        strike: [
          {
            key: "bone-edge",
            name: "骨锋",
            content: "造成 {{actor.damage}} 点伤害",
            ops: [
              { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
            ],
          },
        ],
      },
      components: [
        {
          key: "bone-core",
          name: "骨芯",
          look: "一截指骨。",
          kind: "material" as const,
          components: [],
        },
      ],
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper"
          ? {
              ...actor,
              inventory: [
                ...actor.inventory,
                {
                  key: "bone-relic",
                  name: "骨制遗物",
                  look: "几截骨头用旧线缠在一起。",
                  kind: "special" as const,
                  count: 1,
                  components: [componentBlade],
                },
              ],
            }
          : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "组件身份记录测试局",
      world,
    });
    const gameId = created.game.id;
    const itemRows = await handle.db
      .select()
      .from(itemIdentities)
      .where(eq(itemIdentities.gameId, gameId));
    expect(itemRows.map((row) => row.key)).toEqual(
      expect.arrayContaining(["bone-relic", "bone-blade", "bone-core"]),
    );
    const affixRows = await handle.db
      .select()
      .from(affixIdentities)
      .where(eq(affixIdentities.gameId, gameId));
    expect(affixRows.some((row) => row.key === "bone-edge")).toBe(true);
  });

  it("audits only non-item definitions, so item rows cannot collide with them", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "道具不参与审计测试局",
      world: TEST_WORLD,
    });
    const gameId = created.game.id;
    const keeper = (await collectGameIdentityEntries(handle.db, gameId)).find(
      (entry) => entry.kind === "actor" && entry.name === "守烬人",
    );
    if (!keeper?.entityId) {
      throw new Error("测试世界缺少守烬人");
    }
    await handle.db.insert(actorItems).values({
      id: crypto.randomUUID(),
      actorId: keeper.entityId,
      key: "shadow-blade",
      name: "守烬人",
      look: "与角色同名的道具。",
      kind: "special",
      stats: toStats({}),
      affixes: {},
      actions: [],
    });
    await expect(assertGameIdentitiesUnique(handle.db, gameId)).resolves.toBeUndefined();
  });
});
