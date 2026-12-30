import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEATH_SENTENCE } from "../src/game/kernel/observation-text/death";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD, worldWithDefaultPlayerActor } from "./test-world";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors, agentMemories, appearances } from "../src/db/schema";
import { describeStats } from "../src/game/agents/actor-turn/tools";
import { runAgentTurn } from "../src/game/agents/actor-turn/turn";
import { formatForm } from "../src/game/agents/appearance/form";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { loadAgentMemory } from "../src/game/memory/store";
import { releaseActorControl, takeActorControl } from "../src/game/persistence/actor-controls";
import { claimDeath } from "../src/game/persistence/death-declarations";
import { advanceAppearance } from "../src/game-ops/appearance";
import { declareDeaths } from "../src/game-ops/death-declare";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { declaredNames, failureReasons, settleAllDeaths, strike } from "./death-report";
import { actorItemSeq, dropBagItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 提交一个 wait 的 NPC 服务；用于确认死亡 actor 根本进不了 loop。 */
class WaitService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = [
      { id: "call-1", type: "function" as const, function: { name: "wait", arguments: "{}" } },
      {
        id: "call-2",
        type: "function" as const,
        function: { name: "finish_turn", arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** 内容里直接把 hp 写成 0：这就是尸体的唯一表达方式。 */
const DEAD_CONTENT_WORLD = {
  ...TEST_WORLD,
  actors: TEST_WORLD.actors.map((actor) =>
    actor.name === "提灯修士"
      ? {
          ...actor,
          hp: 0,
          equipment: {},
          inventory: [
            ...actor.inventory,
            {
              key: "ash-token",
              name: "灰烬符牌",
              look: "一块被烟熏黑的铜牌。",
              kind: "special" as const,
              count: 1,
            },
          ],
        }
      : actor,
  ),
};

describe.skipIf(!testDatabaseUrl)("actor status", () => {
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

  it("内容写 hp: 0 就是尸体，属性仍照常保留", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "内容尸体测试局",
      world: DEAD_CONTENT_WORLD,
    });

    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(0);

    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    expect(describeStats(monk)).toContain("HP：0/10");
    expect(describeStats(monk)).toContain("状态：已死亡");
  });

  it("尸体仍然可以被搜刮，但不会进入 NPC loop", async () => {
    // 搜刮尸体走 loot；steal 只对活人，所以这条用例自己就是两者分工的回归。
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体搜刮测试局",
      world: DEAD_CONTENT_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    // 死亡宣布把非装备类道具转进掉落背包；装备类留在原背包，不在这条通道上。
    await declareDeaths(handle.db, created.game.slug, { openTasks: false });

    const looted = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "loot",
      target: "提灯修士",
      items: [await dropBagItemSeq(handle.db, created.game.slug, "提灯修士", "灰烬符牌")],
    });
    expect(looted.ok).toBe(true);

    await expect(
      runAgentTurn(handle.db, created.game.slug, "提灯修士", new WaitService()),
    ).rejects.toThrow("已死亡");
  });

  it("hp 归零后即使 status 还写着 alive 也被当成死亡", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "hp 唯一真相测试局",
      world: TEST_WORLD,
    });
    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    // 只改 hp，不动 status，模拟外部写入或未来 heal 逻辑遗漏。
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    await expect(
      runAgentTurn(handle.db, created.game.slug, "提灯修士", new WaitService()),
    ).rejects.toThrow("已死亡");

    // 尸体仍可被攻击，只是伤害结算空转；行动主体才必须活着。
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const swing = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    expect(swing.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const updated = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!updated) {
      throw new Error("缺少提灯修士");
    }
    expect(describeStats(updated)).toContain("状态：已死亡");
  });
});

const CONDITION_FACTS = {
  condition: "仰面倒在石阶上，一条腿蜷着，斗篷边缘烧焦，脸上覆着灰，肋侧的轮廓塌下去一块。",
};

/** 按本回合可用工具分别提交情景条件、尸体外观或空的掉落；`calls` 只数外观推理。 */
class DeathAppearanceService implements ChatCompletionService {
  calls = 0;
  input = "";

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolName = (request.tools ?? [])[0]?.function.name;
    if (toolName === "submit_condition") {
      const conditionCalls = [
        {
          id: "conditions-1",
          type: "function" as const,
          function: {
            name: "submit_condition",
            arguments: JSON.stringify(CONDITION_FACTS),
          },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls: conditionCalls },
        finishReason: "tool_calls",
        toolCalls: conditionCalls,
      });
    }
    if (toolName === "drop_materials") {
      const dropCalls = [
        {
          id: "drop-1",
          type: "function" as const,
          function: { name: "drop_materials", arguments: JSON.stringify({ items: [] }) },
        },
      ];
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls: dropCalls },
        finishReason: "tool_calls",
        toolCalls: dropCalls,
      });
    }
    this.calls += 1;
    // 只有第一次迭代带 inputMessage，后续迭代沿用同一份 messages。
    if (this.input === "") {
      this.input = request.inputMessage;
    }
    const toolCalls = [
      {
        id: "appearance-1",
        type: "function" as const,
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({
            appearance: "他倒在石阶上，斗篷翻到一侧，手还按着地面的灰。",
          }),
        },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("death phase", () => {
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

  it("hp 归零后由回合入口宣布并收尾，攻击方不判定死亡", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "死亡宣布测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new DeathAppearanceService();
    const strikeResult = await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);
    expect(strikeResult.ok).toBe(true);
    // 修士没有死（还剩下 HP），所以不该宣布也不该收尾。
    expect(service.calls).toBe(0);

    const before = await getGameState(handle.db, created.game.slug);
    const monkBefore = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monkBefore?.hp).toBe(4);

    // 再打一次把 HP 打到 0：这次收尾会跑一次尸体外观。
    const killed = await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);
    expect(killed.ok).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.input).toContain("## 当前状态");
    expect(service.input).toContain("第三人称");

    const after = await getGameState(handle.db, created.game.slug);
    const monkAfter = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monkAfter?.hp).toBe(0);
    expect(monkAfter?.appearance.text).toContain("倒");
    if (!monkAfter) {
      throw new Error("缺少提灯修士");
    }

    const deathRows = await handle.db
      .select()
      .from(appearances)
      .where(
        and(eq(appearances.signatureId, monkAfter.signature.id), isNull(appearances.supersededAt)),
      );
    expect(deathRows).toHaveLength(1);
    expect(deathRows[0]?.source).toBe("runtime");
    const deathInput = deathRows[0]?.input;
    if (deathInput?.source !== "runtime") {
      throw new Error("缺少死亡外观输入快照");
    }
    // 输入是锁定公式的四个分量：条件原样进快照，文本按同一套模板渲染。
    expect(deathInput.visibleState).toEqual({
      kind: "given",
      text: CONDITION_FACTS.condition,
    });
    expect(deathInput.reused).toBe(false);
    expect(deathInput.inputMessage).toContain("当前状态");
    expect(deathInput.inputMessage).toContain(CONDITION_FACTS.condition);

    // 收尾只跑一次：第二次扫描不再重复调用。
    const again = (await settleAllDeaths(handle.db, created.game.slug, { service })).deaths;
    expect(declaredNames(again)).toEqual([]);
    expect(service.calls).toBe(1);
  });

  it("renders the corpse from conditions instead of the pre-death appearance", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体刷新测试局",
      world: TEST_WORLD,
    });
    const before = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const preDeath = before?.appearance.text ?? "";
    expect(preDeath.length).toBeGreaterThan(0);
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new DeathAppearanceService();
    await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);
    await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);

    // 外观只推理一次；输入由形态 + 穿戴 + 条件构成，没有任何记忆或旧外观。
    expect(service.calls).toBe(1);
    expect(service.input).toContain(CONDITION_FACTS.condition);
    expect(service.input).toContain("## 当前状态");
    expect(service.input).not.toContain(preDeath);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    const rows = await handle.db
      .select()
      .from(appearances)
      .where(and(eq(appearances.signatureId, monk.signature.id), isNull(appearances.supersededAt)));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).toBeTruthy();
  });

  it("复活式写入把 hp 抬回正数后，收尾标记会被清空，下次死亡重新收尾", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "复活标记测试局",
      world: TEST_WORLD,
    });
    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }

    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    const service = new DeathAppearanceService();
    const first = (await settleAllDeaths(handle.db, created.game.slug, { service })).deaths;
    expect(declaredNames(first)).toEqual(["提灯修士"]);

    // 模拟复活：hp 回到正数。
    await handle.db.update(actors).set({ hp: 5 }).where(eq(actors.id, monk.id));
    const cleared = (await settleAllDeaths(handle.db, created.game.slug, { service })).deaths;
    expect(declaredNames(cleared)).toEqual([]);
    const revived = await getGameState(handle.db, created.game.slug);
    expect(
      revived.world.stages
        .flatMap((stage) => stage.actors)
        .find((actor) => actor.name === "提灯修士")?.hp,
    ).toBe(5);

    // 再次死亡 → 重新收尾。
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    const second = (await settleAllDeaths(handle.db, created.game.slug, { service })).deaths;
    expect(declaredNames(second)).toEqual(["提灯修士"]);
    // 条件行换了 id，但文本没变，所以外观命中旧快照。
    expect(service.calls).toBe(1);
  });

  it("认领是 compare-and-set：同一次死亡只有一个调用者有权宣布", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "认领竞争测试局",
      world: TEST_WORLD,
    });
    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    const now = new Date();
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    expect(await claimDeath(handle.db, monk.id, now)).toBe(true);
    expect(await claimDeath(handle.db, monk.id, now)).toBe(false);

    // 条件里带 hp：尸体被抬回正数后，认领不成立，不会被误宣布。
    await handle.db.update(actors).set({ hp: 3 }).where(eq(actors.id, monk.id));
    expect(await claimDeath(handle.db, monk.id, now)).toBe(false);
  });

  it("同一局并发宣布死亡只赢一次", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "并发宣布死亡测试局",
      world: TEST_WORLD,
    });
    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    const [first, second] = await Promise.all([
      declareDeaths(handle.db, created.game.slug),
      declareDeaths(handle.db, created.game.slug),
    ]);
    // 认领是数据库上的 compare-and-set：两个调用合起来只有一个能宣布。
    expect(declaredNames([...first.deaths, ...second.deaths])).toEqual(["提灯修士"]);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.messages.filter((message) => message.kind === "death")).toHaveLength(1);
  });

  it("玩家控制的角色死亡只通知 world，是否收尾留给 world 回合", async () => {
    const world = worldWithDefaultPlayerActor(TEST_WORLD, "提灯修士", (actor) => ({
      ...actor,
      hp: 0,
    }));
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "玩家控制角色离线死亡测试局",
      world,
    });

    // 没有攻击、没有外观服务：只有 hp 归零这个事实。
    const settlements = (await declareDeaths(handle.db, created.game.slug)).deaths;
    expect(declaredNames(settlements)).toEqual(["提灯修士"]);
    expect(failureReasons(settlements, "announce")).toEqual([]);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.status).toBe("active");

    const memory = await loadAgentMemory(handle.db, created.game.id, "world", created.world.id);
    expect(
      memory?.messages.some((message) => message.content.includes("# 玩家控制的角色死亡")),
    ).toBe(true);
  });

  it("world 缺记忆时玩家控制的角色死亡照样宣布，通知失败不回滚认领", async () => {
    const world = worldWithDefaultPlayerActor(TEST_WORLD, "提灯修士", (actor) => ({
      ...actor,
      hp: 0,
    }));
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "玩家控制角色死亡通知失败测试局",
      world,
    });
    // world 聚合不完整：memory 行缺失。
    await handle.db
      .delete(agentMemories)
      .where(and(eq(agentMemories.gameId, created.game.id), eq(agentMemories.ownerType, "world")));

    const settlements = (await declareDeaths(handle.db, created.game.slug)).deaths;
    expect(declaredNames(settlements)).toEqual(["提灯修士"]);
    expect(failureReasons(settlements, "announce")).toEqual([]);

    // 宣布与广播不依赖 world：认领已落账，下一次扫描不会把它当成待收尾的死者。
    const state = await getGameState(handle.db, created.game.slug);
    expect(state.messages.filter((message) => message.kind === "death")).toHaveLength(1);
    expect(declaredNames((await declareDeaths(handle.db, created.game.slug)).deaths)).toEqual([]);
    expect(
      await loadAgentMemory(handle.db, created.game.id, "world", created.world.id),
    ).toBeUndefined();
  });

  it("外观失败的死亡仍会宣布，失败结果交给调用方", async () => {
    const world = worldWithDefaultPlayerActor(TEST_WORLD, "提灯修士", (actor) => ({
      ...actor,
      hp: 1,
      stats: { ...actor.stats, maxHp: 1, block: 0 },
    }));
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "死亡外观失败测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const result = await strike(
      handle.db,
      created.game.slug,
      "守烬人",
      "提灯修士",
      new FailingAppearanceService(),
    );
    expect(result.ok).toBe(true);
    expect(declaredNames(result.deaths ?? [])).toEqual(["提灯修士"]);
    expect(failureReasons(result.deaths ?? [], "announce")).toEqual([]);
    expect(failureReasons(result.deaths ?? [], "appearance")).toEqual([
      { actorName: "提灯修士", reason: expect.any(String) },
    ]);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.status).toBe("active");
  });

  it("调试接管到其他角色后，该角色死亡也通知 world", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "接管角色死亡测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "提灯修士");
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    const settlements = (await declareDeaths(handle.db, created.game.slug)).deaths;
    expect(declaredNames(settlements)).toEqual(["提灯修士"]);
    const memory = await loadAgentMemory(handle.db, created.game.id, "world", created.world.id);
    expect(
      memory?.messages.some((message) => message.content.includes("# 玩家控制的角色死亡")),
    ).toBe(true);
  });

  it("解除绑定后默认可控角色死亡不再通知 world", async () => {
    const world = worldWithDefaultPlayerActor(TEST_WORLD, "提灯修士", (actor) => ({
      ...actor,
      hp: 0,
    }));
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "解除绑定死亡测试局",
      world,
    });
    await releaseActorControl(handle.db, created.game.slug, "提灯修士");

    const settlements = (await declareDeaths(handle.db, created.game.slug)).deaths;
    expect(declaredNames(settlements)).toEqual(["提灯修士"]);
    const memory = await loadAgentMemory(handle.db, created.game.id, "world", created.world.id);
    expect(
      memory?.messages.some((message) => message.content.includes("# 玩家控制的角色死亡")),
    ).toBe(false);
  });
});

describe.skipIf(!testDatabaseUrl)("appearance maintenance", () => {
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

  it("显式名单：活人重算，点名尸体才刷尸体", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观名单测试局",
      world: TEST_WORLD,
    });
    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }

    // 先把修士打死并完成收尾。
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    const service = new DeathAppearanceService();
    expect(
      declaredNames((await settleAllDeaths(handle.db, created.game.slug, { service })).deaths),
    ).toEqual(["提灯修士"]);
    expect(service.calls).toBe(1);
    const corpseAppearance = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士")?.appearance;

    // 只点名两个活人：各推一次，没点名的尸体一条记录都不动。
    const alive = await advanceAppearance(
      handle.db,
      created.game.slug,
      { actors: ["守烬人", "缄默抄经人"] },
      { service },
    );
    expect(alive.results.map((result) => [result.actor, result.ok])).toEqual([
      ["守烬人", true],
      ["缄默抄经人", true],
    ]);
    // 1（尸体收尾）+ 2（活人）= 3，没有第三次给尸体。
    expect(service.calls).toBe(3);
    const untouched = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士")?.appearance;
    expect(untouched?.id).toBe(corpseAppearance?.id);

    // 点名尸体：它真的会走尸体外观，而不是被隐式跳过。
    const corpse = await advanceAppearance(
      handle.db,
      created.game.slug,
      { actors: ["提灯修士"] },
      { service },
    );
    expect(corpse.results.map((result) => [result.actor, result.ok])).toEqual([["提灯修士", true]]);
    // 输入没变：命中当前快照，不重复推理也不写新记录。
    expect(corpse.results[0]?.reused).toBe(true);
    expect(service.calls).toBe(3);

    // 重推尸体不补宣布：已收尾的死人不会被 `deaths` 再扫描到。
    const settled = (await settleAllDeaths(handle.db, created.game.slug, { service })).deaths;
    expect(declaredNames(settled)).toEqual([]);
    expect(service.calls).toBe(3);

    const after = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士")?.appearance;
    expect(after?.id).toBe(corpseAppearance?.id);
  });
});

/** 永远失败的外观服务：模拟 LLM 超时 / 报错。 */
class FailingAppearanceService implements ChatCompletionService {
  calls = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "" },
      finishReason: "error",
      toolCalls: [],
    });
  }
}

describe.skipIf(!testDatabaseUrl)("death phase does not block death", () => {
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

  it("外观推理失败时，死亡照样宣布并广播，尸体退回死亡陈述", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "收尾失败测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const failing = new FailingAppearanceService();
    const kill = () => strike(handle.db, created.game.slug, "守烬人", "提灯修士", failing);
    await kill();
    const killing = await kill();
    // 外观失败不影响行动本身：攻击照样成功，hp 照样归零。
    expect(killing.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    const monk = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(0);
    // 外观没推成 → 退回死亡陈述，不会停在生前的样子。
    expect(monk?.appearance.text).toBe(DEATH_SENTENCE);
    expect(failing.calls).toBeGreaterThan(0);

    // 死亡广播是公共事件，不依赖 LLM。
    const deathMessage = after.messages.find((message) => message.kind === "death");
    expect(deathMessage?.content).toBe("提灯修士倒下了，不再有任何生命迹象。");

    // 死亡已经宣布过：标记已写，再来一次不会重复广播，也不会重试外观。
    const again = (
      await settleAllDeaths(handle.db, created.game.slug, { service: new DeathAppearanceService() })
    ).deaths;
    expect(declaredNames(again)).toEqual([]);
    expect(failureReasons(again, "appearance")).toEqual([]);
    const after2 = await getGameState(handle.db, created.game.slug);
    expect(after2.messages.filter((message) => message.kind === "death")).toHaveLength(1);
  });

  it("没有 LLM 也能宣布死亡：广播与标记都不依赖推理", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无 LLM 宣布死亡测试局",
      world: TEST_WORLD,
    });
    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));

    // 完全不传 service：死亡判定与广播必须照常发生，只有外观快照被跳过。
    const settlements = (await declareDeaths(handle.db, created.game.slug)).deaths;
    expect(declaredNames(settlements)).toEqual(["提灯修士"]);
    expect(failureReasons(settlements, "appearance")).toEqual([]);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.messages.filter((message) => message.kind === "death")).toHaveLength(1);
    expect(
      state.world.stages.flatMap((stage) => stage.actors).find((actor) => actor.name === "提灯修士")
        ?.appearance.id,
    ).toBe(monk.appearance.id);
  });

  it("宣布死亡会写舞台、旁观者与死者自己的记忆", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "死亡广播记忆测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new DeathAppearanceService();
    await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);
    await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const stageId = state.world.stages.find((stage) =>
      stage.actors.some((actor) => actor.name === "提灯修士"),
    )?.id;
    if (!monk || !keeper || !stageId) {
      throw new Error("缺少测试数据");
    }

    const readMemory = async (kind: "stage" | "actor", id: string) => {
      const memory = await loadAgentMemory(handle.db, created.game.id, kind, id);
      return memory?.messages.map((message) => message.content).join("\n") ?? "";
    };
    // 舞台记忆与旁观者记忆都收到死亡事件。
    expect(await readMemory("stage", stageId)).toContain("提灯修士的生命归零");
    expect(await readMemory("actor", keeper.id)).toContain("倒下了，不再有任何生命迹象");
    // 死者自己也留一条，供未来的复活类扩展使用。
    expect(await readMemory("actor", monk.id)).toContain("你已经死亡");
  });
});

/** 记录本回合 input 与完整工具定义的假服务；用于检查目标枚举。 */
class TargetCaptureService implements ChatCompletionService {
  input = "";
  tools: { function: { name: string; parameters: unknown } }[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    // 只有第一次迭代带 inputMessage，后续迭代沿用同一份 messages。
    if (this.input === "") {
      this.input = request.inputMessage;
    }
    this.tools = (request.tools ?? []) as unknown as {
      function: { name: string; parameters: unknown };
    }[];
    const toolCalls = [
      {
        id: "capture-1",
        type: "function" as const,
        function: { name: "finish_turn", arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("corpses can be operated on", () => {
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

  /** 造一具尸体：守烬人两刀打死提灯修士。 */
  const killMonk = async (name: string, service?: ChatCompletionService) => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const actor = service ?? new DeathAppearanceService();
    await strike(handle.db, created.game.slug, "守烬人", "提灯修士", actor);
    await strike(handle.db, created.game.slug, "守烬人", "提灯修士", actor);
    return created;
  };

  const findMonk = async (slug: string) => {
    const state = await getGameState(handle.db, slug);
    return state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
  };

  it("尸体可以被攻击：结算空转，不改 hp，也不重复宣布死亡", async () => {
    const created = await killMonk("攻击尸体测试局");
    const before = await findMonk(created.game.slug);
    expect(before?.hp).toBe(0);

    const again = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    expect(again.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    const monk = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(0);
    expect(monk?.appearance.id).toBe(before?.appearance.id);
    expect(after.messages.filter((message) => message.kind === "death")).toHaveLength(1);
  });

  it("道具可以交给尸体（为复活类玩法留口）", async () => {
    const created = await killMonk("给予尸体测试局");
    const given = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "give",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
    });
    expect(given.ok).toBe(true);

    const monk = await findMonk(created.game.slug);
    expect(monk?.hp).toBe(0);
    expect(monk?.items.map((item) => item.name)).toContain("裂齿短刃");
  });

  it("NPC 的工具目标与观察文本都包含尸体（只有一套规则）", async () => {
    const created = await killMonk("尸体也是合法目标测试局");
    const capture = new TargetCaptureService();
    // 守烬人已经被玩家接管，改用同舞台的旁观者视角检查工具枚举。
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await releaseActorControl(handle.db, created.game.slug, "守烬人");
    await runAgentTurn(handle.db, created.game.slug, "守烬人", capture);

    // strike / give / use 的参数枚举都包含尸体名，没有第二套存活过滤。
    // `use` 与穿戴无关：只看那件道具自己有没有使用词缀。
    for (const toolName of ["strike", "give", "use"]) {
      const tool = capture.tools.find((tool) => tool.function.name === toolName);
      const enumValues = (tool?.function.parameters as { properties?: Record<string, unknown> })
        ?.properties;
      const targetName = enumValues?.targetSignatureSeq as { enum?: number[] } | undefined;
      expect(targetName?.enum?.length).toBeGreaterThan(0);
      expect(targetName?.enum?.every((seq) => Number.isInteger(seq))).toBe(true);
    }
    // 观察文本只有一个「可作用对象」，且包含尸体。
    expect(capture.input).toContain("## 可作用对象");
    expect(capture.input).not.toContain("## 可交谈对象");
    expect(capture.input).toContain("提灯修士");
  });

  it("旁观者与出手者都只知道伤害，对方的剩余生命只有受害者自己知道", async () => {
    // 门廊里加一个旁观者：攻击者与目标之外，必须有第三方才谈得上「旁观者视角」。
    const world = {
      ...TEST_WORLD,
      actors: [
        ...TEST_WORLD.actors,
        {
          key: "bystander-a",
          stageKey: "gate",
          name: "旁听者",
          profile: "一个缩在门廊阴影里的无关者。",
          signature: {
            form: formatForm("人类", "瘦小，总把自己藏在阴影里。"),
            appearance: "只看得见一双贴在石墙后的眼睛。",
          },
          hp: 8,
          stats: { maxHp: 8, strength: 2, wisdom: 1, agility: 2, damage: 0, block: 0 },
          inventory: [],
          actions: ["say", "whisper", "move", "wait"] as const,
        },
      ],
      signatureNames: [
        ...(TEST_WORLD.signatureNames ?? []),
        { observer: "bystander-a", subject: "lantern-monk", name: "提灯修士" },
        { observer: "bystander-a", subject: "ember-keeper", name: "守烬人" },
        { observer: "ember-keeper", subject: "bystander-a", name: "旁听者" },
        { observer: "lantern-monk", subject: "bystander-a", name: "旁听者" },
        { observer: "silent-scribe", subject: "bystander-a", name: "旁听者" },
      ],
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "旁观者信息隔离测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const scribe = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "旁听者");
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!monk || !scribe || !keeper) {
      throw new Error("缺少测试数据");
    }
    const read = async (id: string) => {
      const memory = await loadAgentMemory(handle.db, created.game.id, "actor", id);
      return memory?.messages.map((message) => message.content).join("\n") ?? "";
    };

    // 受害者自己：知道自己掉了多少血。
    const victim = await read(monk.id);
    expect(victim).toContain("造成6点伤害");
    expect(victim).toContain("你剩余 HP 4/10");

    // 同舞台旁观者：知道这一下打得多重、对方有没有倒下，但不知道对方还剩多少生命。
    const observer = await read(scribe.id);
    expect(observer).toContain("守烬人对提灯修士挥击");
    expect(observer).toContain("造成6点伤害");
    expect(observer).not.toContain("剩余 HP");
    expect(observer).not.toContain("倒下");

    // 发起者：知道这一下打得多重，但同样看不到对方的剩余生命。
    const initiatorMemory = await read(keeper.id);
    expect(initiatorMemory).toContain("造成6点伤害");
    expect(initiatorMemory).not.toContain("剩余 HP");
  });

  it("尸体不能自主行动", async () => {
    const created = await killMonk("尸体不能行动测试局");
    // 玩家入口：没接管也不行，接管了也不行——行动入口统一拒绝。
    await expect(
      playerTurn(handle.db, created.game.slug, "提灯修士", {
        kind: "give",
        target: "守烬人",
        item: await actorItemSeq(handle.db, created.game.slug, "提灯修士", "铅封提灯"),
      }),
    ).rejects.toThrow("没有玩家端绑定");

    await takeActorControl(handle.db, created.game.slug, "提灯修士");
    await expect(
      playerTurn(handle.db, created.game.slug, "提灯修士", { kind: "wait" }),
    ).rejects.toThrow("已死亡");
  });
});
