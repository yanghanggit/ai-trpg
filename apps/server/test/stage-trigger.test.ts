/**
 * 舞台触发：游戏编排只在 actor 动作真的留下舞台后果时补 stage 回合。
 *
 * 这里钉住动作层的策略，不测编排；编排的消费逻辑在 `api-client` 的用例里。
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actionSpec } from "../src/game/actions/actor/registry";
import { applyActorPlan } from "../src/game/actor-plan";
import { findActorByName } from "../src/game/actor-state/locate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { signatureSeqOf, stageSeqOf } from "../src/game/kernel/addressing/refs";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("stage trigger", () => {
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
    return (
      await createGame(handle.db, {
        username: DEVELOPER_USER.username,
        name,
        world: TEST_WORLD,
      })
    ).game.slug;
  }

  async function keeperOf(game: string) {
    return findActorByName(await getGameState(handle.db, game), "守烬人").actor;
  }

  const actorSeqOf = (state: Awaited<ReturnType<typeof getGameState>>, name: string) =>
    signatureSeqOf(
      state.world.stages.flatMap((stage) => stage.actors).find((actor) => actor.name === name)
        ?.signature.seq ?? 0,
    );

  const stageSeqOfName = (state: Awaited<ReturnType<typeof getGameState>>, name: string) =>
    stageSeqOf(state.world.stages.find((stage) => stage.name === name)?.seq ?? 0);

  it("本地动作与定点对话不要求舞台回合", async () => {
    const game = await freshGame("舞台触发本地局");
    const state = await getGameState(handle.db, game);
    const keeper = await keeperOf(game);

    const wait = await applyActorPlan(
      handle.db,
      state.game.id,
      keeper.id,
      {
        actions: [{ kind: "wait" }],
      },
      true,
    );
    expect(wait).toMatchObject({ ok: true, needsStage: false });

    const say = await applyActorPlan(
      handle.db,
      state.game.id,
      keeper.id,
      {
        actions: [
          {
            kind: "say",
            targetSignatureSeq: actorSeqOf(state, "提灯修士"),
            message: "钟声还在吗？",
          },
        ],
      },
      true,
    );
    expect(say).toMatchObject({ ok: true, needsStage: false });

    const unequip = await applyActorPlan(
      handle.db,
      state.game.id,
      keeper.id,
      {
        actions: [{ kind: "unequip", slots: ["armor"] }],
      },
      true,
    );
    expect(unequip).toMatchObject({ ok: true, needsStage: false });
  });

  it("位移的表达落在到达地：move 与 teleport 都指向新舞台", async () => {
    const game = await freshGame("舞台触发位移局");
    const state = await getGameState(handle.db, game);
    const keeper = await keeperOf(game);

    const move = await applyActorPlan(
      handle.db,
      state.game.id,
      keeper.id,
      {
        actions: [{ kind: "move", targetStageSeq: stageSeqOfName(state, "断钟中殿") }],
      },
      true,
    );
    expect(move).toMatchObject({ ok: true, needsStage: true });
    // 表达的那一处是到达地，不是出手地。
    expect(move.stage?.name).toBe("断钟中殿");
    expect(move.stage?.id).toBe(state.world.stages.find((stage) => stage.name === "断钟中殿")?.id);

    expect(actionSpec("teleport").needsStage).toBe(true);
  });

  it("无目标喊话与其他对话一样不要求舞台回合；舞台动作即使不点名也要求", async () => {
    const game = await freshGame("舞台触发公共局");
    const state = await getGameState(handle.db, game);
    const keeper = await keeperOf(game);

    const announce = await applyActorPlan(
      handle.db,
      state.game.id,
      keeper.id,
      {
        actions: [{ kind: "announce", message: "芝麻开门。" }],
      },
      true,
    );
    expect(announce).toMatchObject({ ok: true, needsStage: false });

    // 拾取是舞台-owned 状态变化；这里只断言策略，实际拾取由 items 用例覆盖。
    expect(actionSpec("pickup").needsStage).toBeUndefined();
    expect(actionSpec("use").needsStage).toBeUndefined();
    expect(actionSpec("fit").needsStage).toBeUndefined();
  });

  it("真的造成伤害的攻击要求舞台回合", async () => {
    const game = await freshGame("舞台触发战斗局");
    const state = await getGameState(handle.db, game);
    const keeper = await keeperOf(game);

    const strike = await applyActorPlan(
      handle.db,
      state.game.id,
      keeper.id,
      {
        actions: [{ kind: "strike", targetSignatureSeq: actorSeqOf(state, "提灯修士") }],
      },
      true,
    );
    expect(strike).toMatchObject({ ok: true, needsStage: true });
  });

  it("攻击按实际命中结果决定：没造成伤害不推舞台，造成伤害才推", async () => {
    const strike = actionSpec("strike");
    const judge = (dealtDamage: number, targetDied = false) =>
      typeof strike.needsStage === "function"
        ? strike.needsStage({
            feedback: "",
            outcomes: [{ actorId: "target", dealtDamage, targetDied }],
          })
        : (strike.needsStage ?? true);

    expect(judge(0)).toBe(false);
    expect(judge(1)).toBe(true);
    expect(judge(0, true)).toBe(true);
  });
});
