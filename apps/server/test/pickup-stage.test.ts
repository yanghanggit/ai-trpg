import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { parseWorldContent } from "../src/game/world-definition";
import { DEVELOPER_USER } from "../src/identity";
import { gateItemSeq, zoneItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function torch(key: string, name: string) {
  return {
    key,
    name,
    look: "测试用的舞台武器。",
    kind: "weapon" as const,
    count: 1,
    stats: { damage: 7, block: 1 },
  };
}

function scenery(key: string, name: string) {
  return {
    key,
    name,
    look: "测试用的布景。",
    kind: "scenery" as const,
  };
}

/** 同一舞台的区域与通路都放可拾取道具，另有布景与第二个舞台的道具作对照。 */
const PICKUP_WORLD = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) => {
    if (stage.key === "gate") {
      return {
        ...stage,
        gates: (stage.gates ?? []).map((gate) =>
          gate.key === "latch"
            ? {
                ...gate,
                items: [torch("torch-gate", "通路火把"), scenery("gate-scenery", "门闩机关")],
              }
            : gate,
        ),
        zones: [
          {
            key: "latch",
            name: "门闩",
            situation: "门板上被灰烬塞住的门闩。",
            items: [torch("torch-latch", "区域火把"), scenery("zone-scenery", "墙上暗格")],
          },
          {
            key: "niche",
            name: "壁龛",
            situation: "门边凹进去的浅龛。",
            items: [
              torch("torch-niche", "壁龛火把"),
              {
                key: "spare-key",
                name: "备用钥匙",
                look: "一把没有齿纹的钥匙。",
                kind: "special" as const,
                count: 1,
              },
            ],
          },
        ],
      };
    }
    if (stage.key === "nave") {
      return {
        ...stage,
        zones: (stage.zones ?? []).map((zone) =>
          zone.key === "arch" ? { ...zone, items: [torch("torch-nave", "中殿火把")] } : zone,
        ),
      };
    }
    return stage;
  }),
};

describe("pickup stage items", () => {
  it("accepts pickable items under both zones and gates", () => {
    expect(() => parseWorldContent(PICKUP_WORLD)).not.toThrow();
  });
});

describe.skipIf(!testDatabaseUrl)("pickup stage items (db)", () => {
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

  it("picks items by sequence from zones and gates on the current stage", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台拾取测试局",
      world: PICKUP_WORLD,
    });
    const slug = created.game.slug;
    await takeActorControl(handle.db, slug, "守烬人");

    const stageItems = async () => {
      const state = await getGameState(handle.db, slug);
      const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
      const zoneItems = (name: string) =>
        stage?.zones.find((zone) => zone.name === name)?.items.map((item) => item.name) ?? [];
      const gateItems = (name: string) =>
        stage?.gates.find((gate) => gate.name === name)?.items.map((item) => item.name) ?? [];
      return { state, zoneItems, gateItems };
    };

    // 通路上的道具：按序号取走，反馈标出「通路」。
    const fromGate = await playerTurn(handle.db, slug, "守烬人", {
      kind: "pickup",
      item: await gateItemSeq(handle.db, slug, "灰烬门廊", "门闩", "通路火把"),
    });
    expect(fromGate.ok).toBe(true);
    let current = await stageItems();
    expect(current.gateItems("门闩")).toEqual(["门闩机关"]);
    expect(current.zoneItems("门闩")).toEqual(["区域火把", "墙上暗格"]);
    expect(
      current.state.messages.some((message) =>
        message.content.includes("守烬人从通路「门闩」上拾取了通路火把。"),
      ),
    ).toBe(true);

    // 同名区域上的道具：容器类型区分文案。
    const fromZone = await playerTurn(handle.db, slug, "守烬人", {
      kind: "pickup",
      item: await zoneItemSeq(handle.db, slug, "灰烬门廊", "门闩", "区域火把"),
    });
    expect(fromZone.ok).toBe(true);
    current = await stageItems();
    expect(current.zoneItems("门闩")).toEqual(["墙上暗格"]);
    expect(
      current.state.messages.some((message) =>
        message.content.includes("守烬人从区域「门闩」上拾取了区域火把。"),
      ),
    ).toBe(true);

    // 另一个区域照常可取。
    const secondZone = await playerTurn(handle.db, slug, "守烬人", {
      kind: "pickup",
      item: await zoneItemSeq(handle.db, slug, "灰烬门廊", "壁龛", "壁龛火把"),
    });
    expect(secondZone.ok).toBe(true);
    current = await stageItems();
    expect(current.zoneItems("壁龛")).toEqual(["备用钥匙"]);
    const keeper = current.state.world.stages
      .find((stage) => stage.name === "灰烬门廊")
      ?.actors.find((actor) => actor.name === "守烬人");
    const torches = keeper?.items.filter((item) => item.key?.startsWith("torch-")) ?? [];
    expect(torches.map((item) => [item.key, item.name, item.count]).sort()).toEqual([
      ["torch-gate", "通路火把", 1],
      ["torch-latch", "区域火把", 1],
      ["torch-niche", "壁龛火把", 1],
    ]);

    // 布景仍然不可拾取，区域与通路都一样。
    await expect(
      playerTurn(handle.db, slug, "守烬人", {
        kind: "pickup",
        item: await gateItemSeq(handle.db, slug, "灰烬门廊", "门闩", "门闩机关"),
      }),
    ).rejects.toThrow(/布景道具不能拾取/);
    await expect(
      playerTurn(handle.db, slug, "守烬人", {
        kind: "pickup",
        item: await zoneItemSeq(handle.db, slug, "灰烬门廊", "门闩", "墙上暗格"),
      }),
    ).rejects.toThrow(/布景道具不能拾取/);

    // 不存在的序号与别的舞台上的序号都按当前舞台拒绝。
    await expect(
      playerTurn(handle.db, slug, "守烬人", { kind: "pickup", item: 999 }),
    ).rejects.toThrow(/当前舞台上没有这件道具/);
    await expect(
      playerTurn(handle.db, slug, "守烬人", {
        kind: "pickup",
        item: await zoneItemSeq(handle.db, slug, "断钟中殿", "拱门", "中殿火把"),
      }),
    ).rejects.toThrow(/当前舞台上没有这件道具/);
  });
});
