import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors, corpseTasks, jobs } from "../src/db/schema";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { StatusEffectInput } from "../src/game/kernel/status-effects";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { listGameMessages } from "../src/game/persistence/game-messages";
import type { StatusEffectTick } from "../src/game/status-effects/tick";
import { appearanceNeedsUpdate, tickActorStatusEffects } from "../src/game/status-effects/tick";
import { submitIdentityCognition } from "../src/game-ops/cognition";
import { CORPSE_JOB } from "../src/game-ops/corpse-jobs";
import { emptyTurn, settleAfterCommit, submitPlayerAction } from "../src/game-ops/play";
import { createRoundOp } from "../src/game-ops/round";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { silentService } from "./silent-service";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const KEEPER = "守烬人";

function worldWithStatusEffects(statusEffects: readonly StatusEffectInput[]) {
  return {
    ...TEST_WORLD,
    actors: TEST_WORLD.actors.map((actor) =>
      actor.name === KEEPER ? { ...actor, statusEffects: statusEffects } : actor,
    ),
  };
}

describe.skipIf(!testDatabaseUrl)("status effect ticks", () => {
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

  async function freshGame(name: string, statusEffects: readonly StatusEffectInput[]) {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: worldWithStatusEffects(statusEffects),
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === KEEPER);
    if (!keeper) {
      throw new Error(`缺少 ${KEEPER}`);
    }
    await createRoundOp(handle.db, created.game.slug);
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
        statusEffectKey: "permanent",
        statusEffectName: "永久",
        content: "一直在。",
        mode: "static",
        durationBefore: -1,
        durationAfter: -1,
        applied: true,
        expired: false,
        inAppearance: false,
      },
      {
        statusEffectKey: "two",
        statusEffectName: "两回合",
        content: "还会持续两回合。",
        mode: "static",
        durationBefore: 2,
        durationAfter: 1,
        applied: true,
        expired: false,
        inAppearance: false,
      },
      {
        statusEffectKey: "one",
        statusEffectName: "一回合",
        content: "只持续一回合。",
        mode: "static",
        durationBefore: 1,
        durationAfter: 0,
        applied: true,
        expired: true,
        inAppearance: false,
      },
      {
        statusEffectKey: "zero",
        statusEffectName: "已到期",
        content: "已经过期。",
        mode: "static",
        durationBefore: 0,
        durationAfter: 0,
        applied: false,
        expired: true,
        inAppearance: false,
      },
    ]);
    expect(logger.debug).toHaveBeenCalledTimes(4);

    let state = await getGameState(handle.db, game.slug);
    let keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(
      keeper?.statusEffects.map((statusEffect) => [statusEffect.key, statusEffect.duration]),
    ).toEqual([
      ["permanent", -1],
      ["two", 1],
    ]);

    // 第二回合：two 减到 0 被移除；永久效果仍在。
    await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    state = await getGameState(handle.db, game.slug);
    keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(
      keeper?.statusEffects.map((statusEffect) => [statusEffect.key, statusEffect.duration]),
    ).toEqual([["permanent", -1]]);
  });

  it("到期离场：公共事件与当事人自述各一条", async () => {
    const game = await freshGame("状态效果到期事件测试局", [
      {
        key: "wet",
        name: "淋湿",
        content: "雨还没干。",
        appearance: "靴口一圈深色。",
        duration: 1,
      },
      { key: "echo", name: "耳中余响", content: "声音退远了。", duration: 1 },
    ]);

    await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);

    const messages = await listGameMessages(handle.db, game.game.id);
    expect(
      messages
        .filter((message) => message.kind === "status_effect_change")
        .map((message) => message.content),
    ).toEqual([`${KEEPER}身上的「淋湿」消退了。`, `${KEEPER}身上的「耳中余响」消退了。`]);

    const memories = await getGameMemories(handle.db, game.game.id);
    const keeper = memories.find((item) => item.name === KEEPER);
    const selfNotes = (keeper?.messages ?? []).filter((message) =>
      message.content.includes("你身上没了"),
    );
    expect(selfNotes).toHaveLength(2);
    expect(selfNotes[0]?.content).toContain("你身上没了「淋湿」。");
    expect(selfNotes[1]?.content).toContain("你身上没了「耳中余响」。");
  });

  it("开局观察带出自带效果的规则文本", async () => {
    const game = await freshGame("状态效果开局观察测试局", [
      {
        key: "wet",
        name: "淋湿",
        content: "从桥头到门口那几步路，雨灌满了衣领。",
        duration: 3,
      },
    ]);

    const memories = await getGameMemories(handle.db, game.game.id);
    const keeper = memories.find((item) => item.name === KEEPER);
    const opening = keeper?.messages.find((message) => message.content.includes("# 本局开局处境"));
    expect(opening?.content).toContain("## 你身上的状态");
    expect(opening?.content).toContain("- 淋湿：从桥头到门口那几步路，雨灌满了衣领。");
  });

  it("静态 DOT 在同一事务里扣血并递减，到期移除", async () => {
    const game = await freshGame("状态效果 DOT 测试局", [
      {
        key: "rot",
        name: "尸毒",
        content: "伤口在发黑。",
        duration: 2,
        ops: [{ kind: "damage", damageAmount: 2 }],
      },
    ]);

    const first = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    expect(first.ticks[0]).toMatchObject({
      mode: "static",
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
    const game = await freshGame("状态效果空回合测试局", [
      { key: "poison", name: "中毒", content: "毒还在。", duration: 2 },
    ]);

    await emptyTurn(handle.db, game.slug, { actors: [KEEPER] });
    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.statusEffects).toMatchObject([{ key: "poison", duration: 1 }]);
  });

  it("玩家动作回合递减；直接认知不推进回合，不递减", async () => {
    const actionGame = await freshGame("状态效果玩家动作测试局", [
      { key: "poison", name: "中毒", content: "毒还在。", duration: 1 },
    ]);
    await takeActorControl(handle.db, actionGame.slug, KEEPER);
    await submitPlayerAction(
      handle.db,
      actionGame.slug,
      KEEPER,
      { actions: [{ kind: "wait" }] },
      { service: silentService, inferenceService: silentService },
    );
    let state = await getGameState(handle.db, actionGame.slug);
    let keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === actionGame.keeperId);
    expect(keeper?.statusEffects).toEqual([]);

    const cognitionGame = await freshGame("状态效果直接认知测试局", [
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
    await submitIdentityCognition(handle.db, cognitionGame.slug, KEEPER, {
      identities: [{ targetSignatureSeq: target.signature.seq, name: "陌生人" }],
    });
    state = await getGameState(handle.db, cognitionGame.slug);
    keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === cognitionGame.keeperId);
    expect(keeper?.statusEffects).toHaveLength(1);
  });

  it("空回合的 DOT 打死 actor 时补死亡宣布并交给收尾作业", async () => {
    const game = await freshGame("状态效果空回合致死测试局", [
      {
        key: "rot",
        name: "尸毒",
        content: "伤口在发黑。",
        duration: 1,
        ops: [{ kind: "damage", damageAmount: 2 }],
      },
    ]);
    await handle.db.update(actors).set({ hp: 1 }).where(eq(actors.id, game.keeperId));

    // HTTP 侧的空回合不等收尾推理：显式交给作业。
    await emptyTurn(handle.db, game.slug, { actors: [KEEPER] }, { deathDispatch: "job" });

    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(keeper?.hp).toBe(0);
    const [task] = await handle.db
      .select()
      .from(corpseTasks)
      .where(eq(corpseTasks.actorId, game.keeperId));
    expect(task?.status).toBe("pending");
    // 执行状态归作业行：这一具确实入过队。
    const [job] = await handle.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.gameId, game.game.id), eq(jobs.kind, CORPSE_JOB)));
    expect(job).toBeDefined();
  });

  it("直接入口的空回合当场收尾：DOT 打死后尸体任务完成", async () => {
    const game = await freshGame("状态效果空回合即时收尾测试局", [
      {
        key: "rot",
        name: "尸毒",
        content: "伤口在发黑。",
        duration: 1,
        ops: [{ kind: "damage", damageAmount: 2 }],
      },
    ]);
    await handle.db.update(actors).set({ hp: 1 }).where(eq(actors.id, game.keeperId));

    // 不给 deathDispatch：直接入口默认 inline，这一回合就把尸体处理完。
    await emptyTurn(
      handle.db,
      game.slug,
      { actors: [KEEPER] },
      { inferenceService: new CorpseSettleService() },
    );

    const [task] = await handle.db
      .select()
      .from(corpseTasks)
      .where(eq(corpseTasks.actorId, game.keeperId));
    expect(task?.status).toBe("done");
    const [job] = await handle.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.gameId, game.game.id), eq(jobs.kind, CORPSE_JOB)));
    expect(job).toBeUndefined();

    const state = await getGameState(handle.db, game.slug);
    const corpse = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === game.keeperId);
    expect(corpse?.appearance.text).toContain("侧卧在灰里");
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

  it("状态效果结算失败不抛错，原因回到结果面的缺口", async () => {
    const game = await freshGame("状态效果失败露出局", []);
    const settled = await settleAfterCommit(handle.db, game.game.id, {
      actorId: randomUUID(),
      services: {},
    });
    expect(settled.status).toBeUndefined();
    expect(settled.statusEffectsChangedAppearance).toBe(false);
    expect(settled.statusEffectsError).toContain("actor 不存在");
  });
});

/** 收尾一具尸体要的三次提交：情景条件、尸体外观、空掉落。 */
class CorpseSettleService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolName = (request.tools ?? [])[0]?.function.name;
    const submit = (name: string, args: Record<string, unknown>) => {
      const toolCalls = [
        {
          id: name,
          type: "function" as const,
          function: { name, arguments: JSON.stringify(args) },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls },
        finishReason: "tool_calls",
        toolCalls,
      });
    };
    if (toolName === "submit_condition") {
      return submit(toolName, { condition: "侧卧在灰里，衣衫塌下去一块。" });
    }
    if (toolName === "submit_appearance") {
      return submit(toolName, { appearance: "他侧卧在灰里，衣衫塌下去一块。" });
    }
    if (toolName === "drop_materials") {
      return submit("finish_actor_death", {});
    }
    throw new Error(`收尾假服务不认这个工具: ${toolName}`);
  }
}

/** 只用来证明「没被调用」：真被调用就抛错，外观会记成失败，计数也会露馅。 */
class ForbiddenAppearance {
  calls = 0;

  async complete(): Promise<never> {
    this.calls += 1;
    throw new Error("不该为死者渲染活人外观");
  }
}

describe.skipIf(!testDatabaseUrl)("状态效果与外观", () => {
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

  it("DOT 在空回合里打死人时不套活人公式", async () => {
    const statusEffects: StatusEffectInput[] = [
      {
        key: "rot",
        name: "尸毒",
        content: "伤口在发黑。",
        appearance: "手背上爬着一道发黑的痕。",
        duration: 3,
        ops: [{ kind: "damage", damageAmount: 99 }],
      },
    ];
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "DOT 打死人测试局",
      world: worldWithStatusEffects(statusEffects),
    });
    const forbidden = new ForbiddenAppearance();
    await createRoundOp(handle.db, created.game.slug);

    await emptyTurn(
      handle.db,
      created.game.slug,
      { actors: [KEEPER] },
      { inferenceService: forbidden, deathDispatch: "job" },
    );

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === KEEPER);
    expect(keeper?.hp).toBe(0);
    // 死了就不按活人公式重算：外观仍是开局那条，尸体外观归死亡管线。
    expect(forbidden.calls).toBe(0);
  });
});

describe("appearanceNeedsUpdate", () => {
  const tick = (over: Partial<StatusEffectTick>) => ({
    statusEffectKey: "wet",
    statusEffectName: "淋湿",
    content: "雨水",
    mode: "static" as const,
    durationBefore: 1,
    durationAfter: 0,
    applied: true,
    expired: true,
    inAppearance: true,
    ...over,
  });
  const result = (ticks: StatusEffectTick[], alive = true) => ({
    actorId: "actor",
    actorName: "某人",
    alive,
    ticks,
  });

  it("站进外观的那条离开集合才算变化", () => {
    expect(appearanceNeedsUpdate(result([tick({})]))).toBe(true);
    expect(appearanceNeedsUpdate(result([tick({ applied: false })]))).toBe(true);
  });

  it("时长递减、纯数值变化与不进外观的那条都不算", () => {
    expect(appearanceNeedsUpdate(result([tick({ expired: false, durationAfter: 2 })]))).toBe(false);
    expect(appearanceNeedsUpdate(result([tick({ inAppearance: false })]))).toBe(false);
    expect(appearanceNeedsUpdate(result([]))).toBe(false);
  });

  it("人已经死了不算：尸体外观归死亡管线", () => {
    expect(appearanceNeedsUpdate(result([tick({})], false))).toBe(false);
  });
});
