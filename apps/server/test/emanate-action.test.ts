import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { applyActorPlan } from "../src/game/actor-plan";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { getGameMemories, loadAgentMemory } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { setActorConcealed } from "../src/game/persistence/actors";
import { listGameMessages } from "../src/game/persistence/game-messages";
import { submitPlayerAction } from "../src/game-ops/play";
import { DEVELOPER_USER } from "../src/identity";
import { silentService } from "./silent-service";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const EMANATE_WORLD = {
  ...TEST_WORLD,
  actors: TEST_WORLD.actors.map((actor) =>
    actor.name === "守烬人" ? { ...actor, actions: [...actor.actions, "emanate" as const] } : actor,
  ),
};

describe.skipIf(!testDatabaseUrl)("emanate 非语言公开表示", () => {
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

  async function freshGame(name: string) {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: EMANATE_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!keeper) {
      throw new Error("缺少守烬人");
    }
    return { slug: created.game.slug, gameId: created.game.id, keeperId: keeper.id };
  }

  it("落账公共事件、舞台广播与舞台记忆，发起者只拿行动反馈；不要求舞台回合", async () => {
    const { gameId, keeperId } = await freshGame("发出落账测试局");
    const result = await applyActorPlan(
      handle.db,
      gameId,
      keeperId,
      { actions: [{ kind: "emanate", message: "（低吼）喉咙里滚出一串闷响。" }] },
      true,
    );
    expect(result).toMatchObject({ ok: true, needsStage: false });

    const messages = await listGameMessages(handle.db, gameId);
    const emanated = messages.find((message) => message.kind === "emanate");
    expect(emanated?.content).toBe("守烬人发出：（低吼）喉咙里滚出一串闷响。");
    expect(emanated?.sourceActorId).toBe(keeperId);
    expect(emanated?.targetActorId).toBeNull();

    const memories = await getGameMemories(handle.db, gameId);
    const observer = memories.find(
      (memory) =>
        memory.ownerId !== keeperId &&
        memory.messages.some((message) => message.content.includes("守烬人发出（舞台：灰烬门廊）")),
    );
    expect(observer).toBeDefined();
    const observation = observer?.messages.find((message) =>
      message.content.includes("守烬人发出（舞台：灰烬门廊）"),
    );
    const observationMeta = observation?.metadata as Record<string, unknown>;
    expect(observationMeta.kind).toBe(MEMORY_KINDS.actionObservation);
    expect(observationMeta.sourceActorId).toBe(keeperId);
    expect(observationMeta.dialogue).toBeUndefined();

    const state = await getGameState(handle.db, gameId);
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === keeperId),
    );
    if (!stage) {
      throw new Error("缺少舞台");
    }
    const stageMemory = await loadAgentMemory(handle.db, gameId, "stage", stage.id);
    expect(
      stageMemory?.messages.some((message) =>
        message.content.includes("守烬人发出：（低吼）喉咙里滚出一串闷响。"),
      ),
    ).toBe(true);

    const own = await loadAgentMemory(handle.db, gameId, "actor", keeperId);
    const ownFeedback = own?.messages.find((message) =>
      message.content.includes("你（舞台：灰烬门廊）发出："),
    );
    expect(ownFeedback).toBeDefined();
    const feedbackMeta = ownFeedback?.metadata as Record<string, unknown>;
    expect(feedbackMeta.kind).toBe(MEMORY_KINDS.actionFeedback);
    expect(feedbackMeta.dialogue).toBeUndefined();
    expect(feedbackMeta.communicationKind).toBeUndefined();
  });

  it("玩家 emanate 不送台词审核，按普通回合作业落账", async () => {
    const { slug } = await freshGame("发出玩家入口测试局");
    await takeActorControl(handle.db, slug, "守烬人");
    let audited = false;
    const result = await submitPlayerAction(
      handle.db,
      slug,
      "守烬人",
      { actions: [{ kind: "emanate", message: "（低吼）前爪抓地。" }] },
      {
        service: silentService,
        inferenceService: silentService,
        judge: async () => {
          audited = true;
          throw new Error("emanate 不应送审");
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(audited).toBe(false);
    const gameId = (await getGameState(handle.db, slug)).game.id;
    const messages = await listGameMessages(handle.db, gameId);
    expect(messages.some((message) => message.kind === "emanate")).toBe(true);
  });

  it("隐匿者 emanate 会先自动现身，公开事件只有发出本身", async () => {
    const { gameId, keeperId } = await freshGame("发出隐匿测试局");
    await setActorConcealed(handle.db, keeperId, true, new Date());
    const result = await applyActorPlan(
      handle.db,
      gameId,
      keeperId,
      { actions: [{ kind: "emanate", message: "（低吼）朝门口龇牙。" }] },
      true,
    );
    expect(result.ok).toBe(true);
    const state = await getGameState(handle.db, gameId);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === keeperId);
    expect(keeper?.concealed).toBe(false);
    const messages = await listGameMessages(handle.db, gameId);
    expect(messages.filter((message) => message.kind === "emanate")).toHaveLength(1);
    expect(messages.some((message) => message.kind === "reveal")).toBe(false);
  });
});
