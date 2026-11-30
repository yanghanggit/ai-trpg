import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors, deathTasks } from "../src/db/schema";
import {
  createGame,
  getGameState,
  playerRecognizeIdentity,
  playerWait,
  takeActorControl,
  tickActorStatusEffects,
} from "../src/game";
import type { StatusEffectInput } from "../src/game/kernel/status-effects";
import { passTurn } from "../src/game-ops";
import { DEMO_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const KEEPER = "守烬人";

function worldWithEffects(effects: readonly StatusEffectInput[]) {
  return {
    ...TEST_WORLD,
    actors: TEST_WORLD.actors.map((actor) =>
      actor.name === KEEPER ? { ...actor, statusEffects: effects } : actor,
    ),
  };
}

describe.skipIf(!testDatabaseUrl)("status effect ticks", () => {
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

  async function freshGame(name: string, effects: readonly StatusEffectInput[]) {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name,
      world: worldWithEffects(effects),
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === KEEPER);
    if (!keeper) {
      throw new Error(`缺少 ${KEEPER}`);
    }
    return { ...created, keeperId: keeper.id, slug: created.game.slug };
  }

  it("永久保持、非负递减，0 直接清除，减到 0 也移除", async () => {
    const game = await freshGame("状态效果 tick 测试局", [
      { key: "permanent", name: "永久", content: "一直在。", duration: -1 },
      { key: "two", name: "两回合", content: "还会持续两回合。", duration: 2 },
      { key: "one", name: "一回合", content: "只持续一回合。", duration: 1 },
      { key: "zero", name: "已到期", content: "已经过期。", duration: 0 },
    ]);
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const first = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId, {
      logger,
    });
    expect(first.alive).toBe(true);
    expect(first.ticks).toEqual([
      {
        effectKey: "permanent",
        effectName: "永久",
        durationBefore: -1,
        durationAfter: -1,
        applied: true,
        expired: false,
        handler: "placeholder",
      },
      {
        effectKey: "two",
        effectName: "两回合",
        durationBefore: 2,
        durationAfter: 1,
        applied: true,
        expired: false,
        handler: "placeholder",
      },
      {
        effectKey: "one",
        effectName: "一回合",
        durationBefore: 1,
        durationAfter: 0,
        applied: true,
        expired: true,
        handler: "placeholder",
      },
      {
        effectKey: "zero",
        effectName: "已到期",
        durationBefore: 0,
        durationAfter: 0,
        applied: false,
        expired: true,
        handler: "placeholder",
      },
    ]);
    expect(logger.debug).toHaveBeenCalledTimes(4);

    let state = await getGameState(handle.db, game.slug);
    let keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.statusEffects.map((effect) => [effect.key, effect.duration])).toEqual([
      ["permanent", -1],
      ["two", 1],
    ]);

    // 第二回合：two 减到 0 被移除；永久效果仍在。
    await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    state = await getGameState(handle.db, game.slug);
    keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.statusEffects.map((effect) => [effect.key, effect.duration])).toEqual([
      ["permanent", -1],
    ]);
  });

  it("静态 DOT 在同一事务里扣血并递减，到期移除", async () => {
    const game = await freshGame("状态效果 DOT 测试局", [
      {
        key: "rot",
        name: "尸毒",
        content: "伤口在发黑。",
        duration: 2,
        tick: { kind: "damage", amount: 2 },
      },
    ]);

    const first = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    expect(first.ticks[0]).toMatchObject({
      handler: "static",
      durationBefore: 2,
      durationAfter: 1,
      hpBefore: 12,
      hpAfter: 10,
      expired: false,
    });

    let state = await getGameState(handle.db, game.slug);
    let keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.hp).toBe(10);
    expect(keeper?.statusEffects).toMatchObject([{ key: "rot", duration: 1 }]);

    const second = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    expect(second.ticks[0]).toMatchObject({ hpBefore: 10, hpAfter: 8, expired: true });
    state = await getGameState(handle.db, game.slug);
    keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.hp).toBe(8);
    expect(keeper?.statusEffects).toEqual([]);
  });

  it("空回合也递减", async () => {
    const game = await freshGame("状态效果 pass 测试局", [
      { key: "poison", name: "中毒", content: "毒还在。", duration: 2 },
    ]);

    await passTurn(handle.db, game.slug, { actors: [KEEPER] });
    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.statusEffects).toMatchObject([{ key: "poison", duration: 1 }]);
  });

  it("玩家动作回合递减，玩家认知回合也递减", async () => {
    const actionGame = await freshGame("状态效果玩家动作测试局", [
      { key: "poison", name: "中毒", content: "毒还在。", duration: 1 },
    ]);
    await takeActorControl(handle.db, actionGame.slug, KEEPER);
    await playerWait(handle.db, actionGame.slug, KEEPER);
    let state = await getGameState(handle.db, actionGame.slug);
    let keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === actionGame.keeperId);
    expect(keeper?.statusEffects).toEqual([]);

    const cognitionGame = await freshGame("状态效果认知回合测试局", [
      { key: "poison", name: "中毒", content: "毒还在。", duration: 1 },
    ]);
    await takeActorControl(handle.db, cognitionGame.slug, KEEPER);
    state = await getGameState(handle.db, cognitionGame.slug);
    const target = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id !== cognitionGame.keeperId);
    if (!target) {
      throw new Error("测试世界缺少认知目标");
    }
    await playerRecognizeIdentity(handle.db, cognitionGame.slug, KEEPER, {
      targetActorRef: `#${target.signature.seq}`,
      name: "陌生人",
    });
    state = await getGameState(handle.db, cognitionGame.slug);
    keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === cognitionGame.keeperId);
    expect(keeper?.statusEffects).toEqual([]);
  });

  it("空回合的 DOT 打死 actor 时补死亡宣布", async () => {
    const game = await freshGame("状态效果 pass 致死测试局", [
      {
        key: "rot",
        name: "尸毒",
        content: "伤口在发黑。",
        duration: 1,
        tick: { kind: "damage", amount: 2 },
      },
    ]);
    await handle.db.update(actors).set({ hp: 1 }).where(eq(actors.id, game.keeperId));

    await passTurn(handle.db, game.slug, { actors: [KEEPER] });

    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.hp).toBe(0);
    const [task] = await handle.db
      .select()
      .from(deathTasks)
      .where(eq(deathTasks.actorId, game.keeperId));
    expect(task?.status).toBe("declared");
    expect(task?.jobId).not.toBeNull();
  });

  it("死亡 actor 不结算", async () => {
    const game = await freshGame("状态效果死亡测试局", [
      { key: "poison", name: "中毒", content: "毒还在。", duration: 2 },
    ]);
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, game.keeperId));

    const result = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    expect(result).toMatchObject({ alive: false, ticks: [] });

    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.statusEffects).toMatchObject([{ key: "poison", duration: 2 }]);
  });
});
