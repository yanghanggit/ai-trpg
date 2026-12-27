import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { parseWorldContent } from "../src/game/world-definition";
import { DEVELOPER_USER } from "../src/identity";
import { anchorItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function torch(key: string, name: string) {
  return {
    key,
    name,
    description: "测试用的舞台武器。",
    kind: "weapon" as const,
    count: 1,
    stats: { damage: 7, block: 1 },
  };
}

/** 同一个舞台的两个锚点各放一件道具。 */
const TWO_ANCHOR_WORLD = {
  ...TEST_WORLD,
  // 这一组只验道具流转：没有通道，门闩就不是通道口，道具挂在它上面才是合法的。
  passages: [],
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          anchors: [
            {
              key: "latch",
              name: "门闩",
              look: "门板上被灰烬塞住的门闩。",
              description: "门闩后的木楔早就朽了。",
              items: [torch("torch-latch", "门闩火把")],
            },
            {
              key: "niche",
              name: "壁龛",
              look: "门边凹进去的浅龛。",
              items: [
                torch("torch-niche", "壁龛火把"),
                {
                  key: "spare-key",
                  name: "备用钥匙",
                  description: "一把没有齿纹的钥匙。",
                  kind: "valuable" as const,
                  count: 1,
                },
              ],
            },
          ],
        }
      : stage,
  ),
};

describe("pickup anchors", () => {
  it("accepts distinct items under different anchors", () => {
    expect(() => parseWorldContent(TWO_ANCHOR_WORLD)).not.toThrow();
  });
});

describe.skipIf(!testDatabaseUrl)("pickup anchors (db)", () => {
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

  it("resolves the item by anchor and rejects a mismatched anchor", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "锚点拾取测试局",
      world: TWO_ANCHOR_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 先拿门闩上的那件，壁龛上的不能被顺手带走。
    const first = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      anchor: "latch",
      item: await anchorItemSeq(handle.db, created.game.slug, "灰烬门廊", "门闩", "门闩火把"),
    });
    expect(first.ok).toBe(true);
    let state = await getGameState(handle.db, created.game.slug);
    let gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const anchorItems = (stageName: string) =>
      gate?.anchors.find((anchor) => anchor.name === stageName)?.items.map((item) => item.name) ??
      [];
    expect(anchorItems("门闩")).toEqual([]);
    expect(anchorItems("壁龛")).toEqual(["壁龛火把", "备用钥匙"]);

    // 锚点对不上：壁龛上没有这件东西。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "pickup",
        anchor: "壁龛",
        item: 999,
      }),
    ).rejects.toThrow("「壁龛」上没有");
    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    expect(keeperMemory?.messages.at(-1)?.content).toContain("「壁龛」上没有");

    // 壁龛上的另一件仍然可取；不同定义各自成行。
    const second = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      anchor: "壁龛",
      item: await anchorItemSeq(handle.db, created.game.slug, "灰烬门廊", "壁龛", "壁龛火把"),
    });
    expect(second.ok).toBe(true);
    state = await getGameState(handle.db, created.game.slug);
    gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const keeper = gate?.actors.find((actor) => actor.name === "守烬人");
    const torches = keeper?.items.filter((item) => item.key?.startsWith("torch-")) ?? [];
    expect(torches.map((item) => [item.key, item.name, item.count]).sort()).toEqual([
      ["torch-latch", "门闩火把", 1],
      ["torch-niche", "壁龛火把", 1],
    ]);
  });
});
