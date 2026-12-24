import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  createGame,
  findActorById,
  findActorByKey,
  findActorByName,
  findActorBySeq,
  findActorBySignatureSeq,
  findAnchorById,
  findAnchorByKey,
  findAnchorByName,
  findAnchorBySeq,
  findItemById,
  findItemByKey,
  findItemByName,
  findItemBySeq,
  findStageById,
  findStageByKey,
  findStageByName,
  findStageBySeq,
  getGameStateSlice,
  loadActorInStageById,
  loadActorInStageByKey,
  loadActorInStageByName,
  loadActorInStageBySeq,
  loadActorInStageBySignatureSeq,
  loadActorItemById,
  loadActorItemByKey,
  loadActorItemByName,
  loadActorItemBySeq,
  loadActorWithStageById,
  loadActorWithStageByKey,
  loadActorWithStageByName,
  loadActorWithStageBySeq,
  loadActorWithStageBySignatureSeq,
  loadStageById,
  loadStageInWorldById,
  loadStageInWorldByKey,
  loadStageInWorldByName,
  loadStageInWorldBySeq,
  loadStageItemById,
  loadStageItemByKey,
  loadStageItemByName,
  loadStageItemBySeq,
  resolveActorByIdInWorld,
  resolveActorByKeyInWorld,
  resolveActorByNameInWorld,
  resolveActorBySeqInWorld,
  resolveActorBySignatureSeqInWorld,
  resolveActorItemById,
  resolveActorItemByKey,
  resolveActorItemByName,
  resolveActorItemBySeq,
  resolveStageByControlRef,
  resolveStageByKey,
  resolveStageBySeq,
  resolveStageItemById,
  resolveStageItemByKey,
  resolveStageItemByName,
  resolveStageItemBySeq,
  type World,
} from "../src/game";
import { signatureSeqOf, stageSeqOf } from "../src/game/kernel/addressing";
import { loadWorldByGame } from "../src/game/persistence/worlds";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const IDENTITY_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          anchors: [
            {
              key: "latch",
              name: "门闩",
              description: "门板上被灰烬塞住的门闩。",
            },
            {
              key: "niche",
              name: "壁龛",
              description: "门边凹进去的浅龛。",
              items: [
                {
                  key: "gate-lamp",
                  name: "门边旧灯",
                  description: "放在壁龛里的一盏旧灯。",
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

describe.skipIf(!testDatabaseUrl)("identity lookup", () => {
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

  it("exposes every identity layer for state actors, stages, anchors and items", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "身份定位状态测试局",
      world: IDENTITY_WORLD,
    });
    const state = await getGameStateSlice(handle.db, created.game.slug);

    const keeper = findActorByKey(state, "ember-keeper");
    expect(findActorById(state, keeper.actor.id).actor.id).toBe(keeper.actor.id);
    expect(findActorBySeq(state, keeper.actor.seq).actor.id).toBe(keeper.actor.id);
    expect(findActorByName(state, "守烬人").actor.id).toBe(keeper.actor.id);
    expect(
      findActorBySignatureSeq(state, signatureSeqOf(keeper.actor.signature.seq)).actor.id,
    ).toBe(keeper.actor.id);

    const gate = findStageByKey(state, "gate");
    expect(findStageById(state, gate.id).key).toBe("gate");
    expect(findStageBySeq(state, gate.seq).key).toBe("gate");
    expect(findStageByName(state, "灰烬门廊")?.id).toBe(gate.id);

    const anchor = findAnchorByKey(gate, "latch");
    expect(findAnchorById(gate, anchor.id).key).toBe("latch");
    expect(findAnchorBySeq(gate, anchor.seq).key).toBe("latch");
    expect(findAnchorByName(gate, "门闩").key).toBe("latch");

    const item = keeper.actor.items.find((candidate) => candidate.key === "cracked-blade");
    if (!item) {
      throw new Error("缺少测试道具");
    }
    expect(findItemById(keeper.actor.items, item.id).name).toBe(item.name);
    expect(findItemByKey(keeper.actor.items, "cracked-blade").id).toBe(item.id);
    expect(findItemBySeq(keeper.actor.items, item.seq).id).toBe(item.id);
    expect(findItemByName(keeper.actor.items, item.name).id).toBe(item.id);

    const itemAnchor = findAnchorByKey(gate, "niche");
    const stageItem = itemAnchor.items[0];
    if (!stageItem) {
      throw new Error("缺少舞台道具");
    }
    expect(findItemByKey(itemAnchor.items, "gate-lamp").id).toBe(stageItem.id);
  });

  it("exposes matching load and resolve entries against stored rows", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "身份定位数据库测试局",
      world: IDENTITY_WORLD,
    });
    const state = await getGameStateSlice(handle.db, created.game.slug);
    const world = await loadWorldByGame(handle.db, state.game.id);
    const keeper = findActorByKey(state, "ember-keeper");
    const gate = findStageByKey(state, "gate");
    const anchor = findAnchorByKey(gate, "latch");
    if (!world) {
      throw new Error("缺少 world 行");
    }

    const stageRow = await loadStageById(handle.db, gate.id);
    if (!stageRow) {
      throw new Error("缺少舞台行");
    }
    expect((await loadStageInWorldById(handle.db, world.id, gate.id))?.key).toBe("gate");
    expect((await loadStageInWorldByKey(handle.db, world.id, "gate"))?.id).toBe(gate.id);
    expect((await loadStageInWorldBySeq(handle.db, world.id, gate.seq))?.id).toBe(gate.id);
    expect((await loadStageInWorldByName(handle.db, world.id, "灰烬门廊"))?.id).toBe(gate.id);
    expect((await resolveStageByControlRef(handle.db, world, gate.id)).id).toBe(gate.id);
    expect((await resolveStageBySeq(handle.db, world, stageSeqOf(gate.seq))).id).toBe(gate.id);
    expect((await resolveStageByKey(handle.db, world, "gate")).id).toBe(gate.id);

    const actorId = keeper.actor.id;
    const actorName = keeper.actor.name;
    const actorKey = keeper.actor.key;
    const actorSeq = keeper.actor.seq;
    const signatureSeq = signatureSeqOf(keeper.actor.signature.seq);
    expect((await loadActorWithStageById(handle.db, world.id, actorId))?.actor.id).toBe(actorId);
    expect((await loadActorWithStageByKey(handle.db, world.id, actorKey))?.actor.id).toBe(actorId);
    expect((await loadActorWithStageBySeq(handle.db, world.id, actorSeq))?.actor.id).toBe(actorId);
    expect(
      (await loadActorWithStageBySignatureSeq(handle.db, world.id, signatureSeq))?.actor.id,
    ).toBe(actorId);
    expect((await loadActorWithStageByName(handle.db, world.id, actorName))?.actor.id).toBe(
      actorId,
    );

    expect((await resolveActorByIdInWorld(handle.db, world.id, actorId)).actor.id).toBe(actorId);
    expect((await resolveActorByKeyInWorld(handle.db, world.id, actorKey)).actor.id).toBe(actorId);
    expect((await resolveActorBySeqInWorld(handle.db, world.id, actorSeq)).actor.id).toBe(actorId);
    expect(
      (await resolveActorBySignatureSeqInWorld(handle.db, world.id, signatureSeq)).actor.id,
    ).toBe(actorId);
    expect((await resolveActorByNameInWorld(handle.db, world.id, actorName)).actor.id).toBe(
      actorId,
    );

    expect((await loadActorInStageById(handle.db, gate.id, actorId))?.id).toBe(actorId);
    expect((await loadActorInStageByKey(handle.db, gate.id, actorKey))?.id).toBe(actorId);
    expect((await loadActorInStageBySeq(handle.db, gate.id, actorSeq))?.id).toBe(actorId);
    expect((await loadActorInStageBySignatureSeq(handle.db, gate.id, signatureSeq))?.id).toBe(
      actorId,
    );
    expect((await loadActorInStageByName(handle.db, gate.id, actorName))?.id).toBe(actorId);

    const item = keeper.actor.items.find((candidate) => candidate.key === "cracked-blade");
    if (!item) {
      throw new Error("缺少测试道具");
    }
    expect((await loadActorItemById(handle.db, actorId, item.id))?.id).toBe(item.id);
    expect((await loadActorItemByKey(handle.db, actorId, "cracked-blade"))?.id).toBe(item.id);
    expect((await loadActorItemBySeq(handle.db, actorId, item.seq))?.id).toBe(item.id);
    expect((await loadActorItemByName(handle.db, actorId, item.name))?.id).toBe(item.id);
    expect((await resolveActorItemById(handle.db, actorId, item.id)).id).toBe(item.id);
    expect((await resolveActorItemByKey(handle.db, actorId, "cracked-blade")).id).toBe(item.id);
    expect((await resolveActorItemBySeq(handle.db, actorId, item.seq)).id).toBe(item.id);
    expect((await resolveActorItemByName(handle.db, actorId, item.name)).id).toBe(item.id);

    const itemAnchor = findAnchorByKey(gate, "niche");
    const stageItem = itemAnchor.items[0];
    if (!stageItem) {
      throw new Error("缺少舞台道具");
    }
    const anchorRef = { key: itemAnchor.key, name: itemAnchor.name };
    expect((await loadStageItemById(handle.db, gate.id, itemAnchor.key, stageItem.id))?.id).toBe(
      stageItem.id,
    );
    expect((await loadStageItemByKey(handle.db, gate.id, itemAnchor.key, "gate-lamp"))?.id).toBe(
      stageItem.id,
    );
    expect((await loadStageItemBySeq(handle.db, gate.id, itemAnchor.key, stageItem.seq))?.id).toBe(
      stageItem.id,
    );
    expect(
      (await loadStageItemByName(handle.db, gate.id, itemAnchor.key, stageItem.name))?.id,
    ).toBe(stageItem.id);
    expect((await resolveStageItemById(handle.db, gate.id, anchorRef, stageItem.id)).id).toBe(
      stageItem.id,
    );
    expect((await resolveStageItemByKey(handle.db, gate.id, anchorRef, "gate-lamp")).id).toBe(
      stageItem.id,
    );
    expect((await resolveStageItemBySeq(handle.db, gate.id, anchorRef, stageItem.seq)).id).toBe(
      stageItem.id,
    );
    expect((await resolveStageItemByName(handle.db, gate.id, anchorRef, stageItem.name)).id).toBe(
      stageItem.id,
    );

    expect(findAnchorByKey(stageRow, anchor.key).id).toBe(anchor.id);
  });
});
