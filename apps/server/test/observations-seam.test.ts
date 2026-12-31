import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { renderAction } from "../src/game/kernel/observation-text/action";
import { getGameMemories } from "../src/game/memory/store";
import {
  appendCustomObservation,
  appendCustomStageObservation,
} from "../src/game/observations/broadcast";
import { appendSelfObservation, appendStageMemory } from "../src/game/observations/direct";
import { setActorConcealed } from "../src/game/persistence/actors";
import { memoryBody } from "./memory-content";
import { TEST_WORLD } from "./test-world";

/**
 * 世界面写 seam：actor 记忆的事件文本（含当事人自述）不得含角色名与引用；
 * stage 自己的记忆是上帝视角，名字合法。
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("world-face write seams", () => {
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

  async function fixture() {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: `写 seam 测试局-${Date.now()}`,
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    const actor = stage?.actors.find((candidate) => candidate.name === "守烬人");
    if (!stage || !actor) {
      throw new Error("TEST_WORLD 缺少夹具");
    }
    return { created, stage, actor };
  }

  async function actorMemory(gameId: string, actorId: string) {
    return (await getGameMemories(handle.db, gameId)).find(
      (memory) => memory.ownerType === "actor" && memory.ownerId === actorId,
    );
  }

  it("rejects a self observation that names an actor", async () => {
    const { created, stage, actor } = await fixture();

    await expect(
      appendSelfObservation(handle.db, created.game.id, stage.id, actor.id, "守烬人看见了你。"),
    ).rejects.toThrow(/自述 不能包含/);

    const memory = await actorMemory(created.game.id, actor.id);
    expect(memory?.messages.some((message) => message.content.includes("守烬人看见了你"))).toBe(
      false,
    );
  });

  it("隐匿发起者的舞台广播在写入层被丢弃，只给目标的观察仍送达", async () => {
    const { created, stage, actor } = await fixture();
    const other = stage.actors.find((candidate) => candidate.id !== actor.id);
    if (!other) {
      throw new Error("TEST_WORLD 缺少同舞台夹具");
    }
    await setActorConcealed(handle.db, actor.id, true, new Date());

    await appendCustomStageObservation(handle.db, created.game.id, stage.id, actor.id, () =>
      renderAction("# 舞台动态\n有人碰响了门闩。", stage.id),
    );
    const afterStageWide = await actorMemory(created.game.id, other.id);
    expect(
      afterStageWide?.messages.some((message) => message.content.includes("有人碰响了门闩")),
    ).toBe(false);

    await appendCustomObservation(
      handle.db,
      created.game.id,
      stage.id,
      actor.id,
      { type: "private", actorId: other.id },
      () => renderAction("# 舞台动态\n你的随身道具被翻过。", stage.id),
    );
    const afterOnly = await actorMemory(created.game.id, other.id);
    expect(
      afterOnly?.messages.some((message) => message.content.includes("你的随身道具被翻过")),
    ).toBe(true);
  });

  it("lets a neutral self observation through and keeps stage memory god-view", async () => {
    const { created, stage, actor } = await fixture();

    await appendSelfObservation(
      handle.db,
      created.game.id,
      stage.id,
      actor.id,
      "火焰舔过你的手背，皮肉在油脂里发紧。",
    );
    const memory = await actorMemory(created.game.id, actor.id);
    expect(
      memory?.messages.some(
        (message) => memoryBody(message.content) === "火焰舔过你的手背，皮肉在油脂里发紧。",
      ),
    ).toBe(true);

    // stage 自己是上帝视角：名字与引用不出现在环境与下推里，但允许出现在它自己的记忆。
    await appendStageMemory(handle.db, created.game.id, stage.id, "# 舞台事件\n守烬人推开了门。", {
      eventKind: "wait",
    });
    const stageMemory = (await getGameMemories(handle.db, created.game.id)).find(
      (entry) => entry.ownerType === "stage" && entry.ownerId === stage.id,
    );
    expect(
      stageMemory?.messages.some((message) => message.content.includes("守烬人推开了门")),
    ).toBe(true);
  });
});
