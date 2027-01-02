import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  runStatusEffectSettlement,
  settleAgentStatusEffects,
} from "../src/game/agents/status-effect-settlement/run";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { StatusEffectInput } from "../src/game/kernel/status-effects";
import { listGameMessages } from "../src/game/persistence/game-messages";
import { tickActorStatusEffects } from "../src/game/status-effects/tick";
import { grantStatusEffect } from "../src/game-ops/status-effects";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const KEEPER = "守烬人";

/** 按脚本回工具调用：每个回合取一条，末尾那条必须是终结工具。 */
class ScriptedService implements ChatCompletionService {
  tools: string[] = [];
  inputs: string[] = [];
  systems: string[] = [];
  calls = 0;

  constructor(private readonly script: ToolCall[]) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    this.inputs.push(request.inputMessage ?? "");
    const system = request.messages.find((message) => message.type === "system");
    if (system !== undefined) {
      this.systems.push(system.content);
    }
    const call = this.script[Math.min(this.calls, this.script.length - 1)];
    this.calls += 1;
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls: call === undefined ? [] : [call] },
      finishReason: "tool_calls",
      toolCalls: call === undefined ? [] : [call],
    });
  }
}

const toolCall = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: `${name}-1`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

describe.skipIf(!testDatabaseUrl)("status effect settlement", () => {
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
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === KEEPER ? { ...actor, statusEffects: [...statusEffects] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world,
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

  it("没有标记为推理的条目就不起结算，服务一次都不调", async () => {
    const game = await freshGame("结算无推理局", [
      { key: "rot", name: "腐坏", content: "伤口在烂。", duration: 2 },
    ]);
    const service = new ScriptedService([toolCall("finish_status_settlement", {})]);
    const tick = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    const outcome = await settleAgentStatusEffects(handle.db, game.game.id, game.keeperId, tick, {
      service,
    });

    expect(outcome).toBeUndefined();
    expect(service.calls).toBe(0);
  });

  it("推理条目按规则文本移除当事人身上的另一条效果", async () => {
    const game = await freshGame("结算移除局", []);
    const tx = handle.db;
    await grantStatusEffect(tx, game.slug, KEEPER, {
      key: "drenched",
      name: "淋湿",
      content: "雨水顺着领口往里灌，衣料贴在皮肤上。",
      duration: 3,
      mode: "agent",
      appearance: "浑身湿透，斗篷沉沉贴在身上",
    });
    await grantStatusEffect(tx, game.slug, KEEPER, {
      key: "warm",
      name: "烘干",
      content: "炉火烘着，身上的湿气一个时辰就散干净：顶掉身上的「淋湿」。",
      duration: 1,
      mode: "agent",
    });

    const service = new ScriptedService([
      toolCall("remove_status_effect", { statusEffectKey: "drenched" }),
      toolCall("finish_status_settlement", {}),
    ]);
    const tick = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    // 烘干按 duration 在计算阶段就到期，到期这一回合仍然执行一次。
    expect(tick.ticks.find((entry) => entry.statusEffectKey === "warm")?.expired).toBe(true);

    const result = await runStatusEffectSettlement(handle.db, game.game.id, game.keeperId, tick, {
      service,
    });
    if (!result.ok) {
      throw new Error(result.reason);
    }

    expect(result.outcome).toMatchObject({
      evaluation: "applied",
      removed: [{ key: "drenched", name: "淋湿" }],
      appearanceChanged: true,
    });
    expect(service.tools).toEqual(["remove_status_effect", "finish_status_settlement"]);
    // 宪法取自建局时的快照，不是写死的常量。
    expect(service.systems[0]).toBe(TEST_WORLD.functionPrompts.statusEffectSettlement);
    const prompt = service.inputs.join("\n");
    expect(prompt).toContain("顶掉身上的「淋湿」");
    // 宿主的内部读数：判断轻重用，不给改数值的工具。
    expect(prompt).toMatch(/HP \d+\/\d+/);
    expect(prompt).toContain("力量");
    expect(prompt).toContain("已含穿戴与在场效果");

    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === KEEPER);
    expect(keeper?.statusEffects).toEqual([]);

    const messages = await listGameMessages(handle.db, game.game.id, {});
    expect(messages.at(-1)?.content).toContain("「淋湿」消退了");
  });

  it("规则文本没有要求就什么都不移除", async () => {
    const game = await freshGame("结算空转局", []);
    await grantStatusEffect(handle.db, game.slug, KEEPER, {
      key: "damp",
      name: "潮气",
      content: "衣服贴在身上，冷。",
      duration: -1,
      mode: "agent",
    });
    await grantStatusEffect(handle.db, game.slug, KEEPER, {
      key: "warm",
      name: "暖和",
      content: "靠近火的这一侧皮肤发暖。",
      duration: 1,
      mode: "agent",
    });

    const service = new ScriptedService([toolCall("finish_status_settlement", {})]);
    const tick = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    const result = await runStatusEffectSettlement(handle.db, game.game.id, game.keeperId, tick, {
      service,
    });
    if (!result.ok) {
      throw new Error(result.reason);
    }

    expect(result.outcome).toMatchObject({ evaluation: "noop", removed: [] });
    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === KEEPER);
    expect(keeper?.statusEffects.map((statusEffect) => statusEffect.key)).toEqual(["damp"]);
  });

  it("键不在当事人身上时被拒，落到账上的是空计划", async () => {
    const game = await freshGame("结算越界局", []);
    await grantStatusEffect(handle.db, game.slug, KEEPER, {
      key: "warm",
      name: "烘干",
      content: "炉火烘着，湿气散了。",
      duration: 1,
      mode: "agent",
    });

    const service = new ScriptedService([
      toolCall("remove_status_effect", { statusEffectKey: "drenched" }),
      toolCall("finish_status_settlement", {}),
    ]);
    const tick = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    const result = await runStatusEffectSettlement(handle.db, game.game.id, game.keeperId, tick, {
      service,
    });
    if (!result.ok) {
      throw new Error(result.reason);
    }

    // 引擎把拒绝交回模型；它这一回合什么都没移除，账上就是空的。
    expect(result.outcome).toMatchObject({ removed: [] });
    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === KEEPER);
    expect(keeper?.statusEffects).toEqual([]);
  });

  it("补充结算失败不抛错，原因交回调用方", async () => {
    const game = await freshGame("结算失败局", [
      {
        key: "warm",
        name: "暖和",
        content: "炉火烘着。",
        duration: 1,
        mode: "agent",
      },
    ]);
    const tick = await tickActorStatusEffects(handle.db, game.game.id, game.keeperId);
    const failing: ChatCompletionService = {
      async complete() {
        throw new Error("模型不可用");
      },
    };
    const result = await runStatusEffectSettlement(handle.db, game.game.id, game.keeperId, tick, {
      service: failing,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain("模型不可用");
    }
    // 时长与数值已经提交，不回滚。
    const state = await getGameState(handle.db, game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === KEEPER);
    expect(keeper?.statusEffects).toEqual([]);
  });
});
