import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actors, droppedItems } from "../src/db/schema";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { parseDropMaterials } from "../src/game/actions/death/drop-materials";
import { runDeathPlan } from "../src/game/agents/death-plan/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { loadAgentMemory } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { writeDroppedItems } from "../src/game/persistence/items";
import { declareDeaths } from "../src/game-ops/death-declare";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { buildActorTurnInput } from "./actor-turn-input";
import { declaredNames, failureReasons, strike } from "./death-report";
import { actorItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const CORPSE_APPEARANCE = "他仰面倒在石阶上，灰袍翻起一角，指缝里嵌着冷灰。";

/** 按本回合可用工具分别提交尸体外观、情景条件与死亡计划的假服务。 */
class DropService implements ChatCompletionService {
  inputs: string[] = [];
  systemPrompts: string[] = [];
  /** 死亡计划那一次带来的完整记忆文本（system + 历史）。 */
  dropMemory: string[] = [];

  constructor(
    private readonly materials: unknown,
    private readonly appearance = CORPSE_APPEARANCE,
  ) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.inputs.push(request.inputMessage);
    this.systemPrompts.push(request.messages[0]?.content ?? "");
    const toolNames = (request.tools ?? []).map((tool) => tool.function.name);
    const submit = (calls: { name: string; args: Record<string, unknown> }[]) => {
      const toolCalls = calls.map((call, index) => ({
        id: `${call.name}-${index}`,
        type: "function" as const,
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      }));
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "", toolCalls },
        finishReason: "tool_calls",
        toolCalls,
      });
    };
    if (toolNames.includes("submit_condition")) {
      return submit([
        {
          name: "submit_condition",
          args: { condition: "仰面倒在石阶上。灰袍翻起一角。指缝里嵌着冷灰。" },
        },
      ]);
    }
    if (toolNames.includes("finish_actor_death")) {
      this.dropMemory.push(request.messages.map((message) => message.content).join("\n"));
      const calls: { name: string; args: Record<string, unknown> }[] = [];
      if (!Array.isArray(this.materials) || this.materials.length > 0) {
        calls.push({ name: "drop_materials", args: { items: this.materials } });
      }
      calls.push({ name: "finish_actor_death", args: {} });
      return submit(calls);
    }
    return submit([{ name: "submit_appearance", args: { appearance: this.appearance } }]);
  }
}

describe("drop materials parser", () => {
  it("只接受合法 key 与 1–2 条材料，空数组拒绝", () => {
    const valid = {
      key: "test-pelt",
      name: "测试兽皮",
      look: "灰褐色，厚得能拧出水。",
    };
    expect(parseDropMaterials({ items: [valid] })).toEqual({
      kind: "drop_materials",
      items: [{ ...valid, count: 1 }],
    });
    expect(parseDropMaterials({ items: [{ ...valid, count: 6 }] }).items[0]?.count).toBe(6);
    expect(parseDropMaterials({ items: [valid, valid] }).items).toHaveLength(2);
    expect(() => parseDropMaterials({ items: [] })).toThrow(/至少/);
  });

  it("拒绝超量、非法 key、同名异 key、同 key 异名与非法数量", () => {
    const valid = { key: "bone-shard", name: "骨片", look: "碎得只剩边角。" };
    expect(() => parseDropMaterials({ items: [valid, valid, valid] })).toThrow(/最多/);
    expect(() => parseDropMaterials({ items: [{ ...valid, key: "" }] })).toThrow(/key/);
    expect(() => parseDropMaterials({ items: [{ ...valid, key: "骨片" }] })).toThrow(/slug/);
    expect(() => parseDropMaterials({ items: [valid, { ...valid, key: "bone-shard-2" }] })).toThrow(
      /重复/,
    );
    expect(() => parseDropMaterials({ items: [valid, { ...valid, name: "另一块骨片" }] })).toThrow(
      /key/,
    );
    expect(() => parseDropMaterials({ items: [{ ...valid, name: "  " }] })).toThrow(/材料名/);
    expect(() => parseDropMaterials({ items: [{ ...valid, count: 0 }] })).toThrow(/数量/);
    expect(() => parseDropMaterials({ items: [{ ...valid, count: 2.5 }] })).toThrow(/数量/);
    expect(() => parseDropMaterials({ items: [{ ...valid, count: 11 }] })).toThrow(/数量/);
    expect(() => parseDropMaterials({ items: "骨片" })).toThrow(/items/);
  });

  it("材料 look 必填、description 可选，且都为单行", () => {
    const base = { key: "bone-shard", name: "骨片", look: "碎得只剩边角。" };
    expect(parseDropMaterials({ items: [base] }).items[0]).toEqual({
      ...base,
      count: 1,
    });
    expect(
      parseDropMaterials({ items: [{ ...base, description: "断面发黑。" }] }).items[0],
    ).toMatchObject({
      look: "碎得只剩边角。",
      description: "断面发黑。",
    });
    expect(() => parseDropMaterials({ items: [{ ...base, look: "" }] })).toThrow(/材料 look/);
    expect(() => parseDropMaterials({ items: [{ ...base, look: "一行\n两行" }] })).toThrow(
      /材料 look 不能换行/,
    );
    expect(() => parseDropMaterials({ items: [{ ...base, description: "  " }] })).toThrow(
      /材料 description/,
    );
  });

  it("材料名、外观与描述是公共标签，允许普通 # 文本但不得含角色名", () => {
    expect(() =>
      parseDropMaterials({ items: [{ key: "bone-shard", name: "#骨片", look: "碎得只剩边角。" }] }),
    ).not.toThrow();
    expect(() =>
      parseDropMaterials({ items: [{ key: "bone-shard", name: "骨片", look: "#12 的碎骨。" }] }),
    ).not.toThrow();
    expect(() =>
      parseDropMaterials(
        { items: [{ key: "bone-shard", name: "守烬人的骨片", look: "碎得只剩边角。" }] },
        ["守烬人"],
      ),
    ).toThrow(/角色名/);
    expect(() =>
      parseDropMaterials(
        { items: [{ key: "bone-shard", name: "骨片", look: "守烬人留下的骨片。" }] },
        ["守烬人"],
      ),
    ).toThrow(/角色名/);
  });
});

describe.skipIf(!testDatabaseUrl)("death drops", () => {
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

  it("掉落材料留在尸体上，靠 loot 取走，不能被使用", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "掉落测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new DropService([
      {
        key: "bloodstained-robe",
        name: "浸血的灰袍碎片",
        look: "边角焦黑，布料里混着石粉。",
        count: 2,
      },
    ]);
    // 修士 HP 10、一刀 3：第一刀不死，第二刀才触发宣布与收尾。
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    const hit = await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);
    expect(declaredNames(hit.deaths ?? [])).toEqual(["提灯修士"]);
    expect(hit.deaths?.[0]?.settlement?.dropped).toEqual(["浸血的灰袍碎片"]);
    expect(failureReasons(hit.deaths ?? [], "drop")).toEqual([]);
    // 死亡计划沿用死者自己的宪法与 memory；任务提示词只放死亡事实与流程。
    expect(
      service.systemPrompts.some(
        (prompt) =>
          prompt.includes(TEST_WORLD.worldPremise) && prompt.includes("你扮演角色: 提灯修士"),
      ),
    ).toBe(true);
    expect(
      service.systemPrompts.every((prompt) => !prompt.includes("你是这个世界的一项职能")),
    ).toBe(true);
    const dropInputs = service.inputs.filter((input) => input.includes("死亡计划"));
    expect(dropInputs.length).toBeGreaterThan(0);
    expect(dropInputs.every((input) => !input.includes(TEST_WORLD.worldPremise))).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    // 材料在尸体掉落道具里，不在舞台或尸体随身道具里：因此不存在 pickup 这条路。
    expect(gate?.zones.flatMap((zone) => zone.items)).toEqual([]);
    const corpse = gate?.actors.find((actor) => actor.name === "提灯修士");
    const material = corpse?.droppedItems.find((item) => item.name === "浸血的灰袍碎片");
    expect(material?.kind).toBe("material");
    expect(material?.components).toEqual([]);
    expect(material?.count).toBe(2);
    expect(material?.stats.damage).toBe(0);
    expect(material?.affixes).toEqual({});

    // 材料随尸体的当前状态进入下一回合观察输入；不追发观察或记忆。
    const observer = gate?.actors.find((actor) => actor.name === "守烬人");
    if (!gate || !observer) {
      throw new Error("缺少灰烬门廊夹具");
    }
    const observation = buildActorTurnInput(state, { actor: observer, stage: gate });
    expect(observation).toContain("掉落道具：");
    expect(observation).toMatch(/浸血的灰袍碎片（道具序号 \d+，材料，count 2）/);

    // 掉落不写过程：材料只进尸体的掉落道具，stage 记忆里不会多出一条「尸体遗留」。
    const memory = await loadAgentMemory(handle.db, created.game.id, "stage", gate?.id ?? "");
    expect(memory?.messages.some((message) => message.content.includes("尸体遗留"))).toBe(false);
    expect(memory?.messages.every((message) => !message.content.includes("浸血的灰袍碎片"))).toBe(
      true,
    );

    const looted = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "loot",
      target: "提灯修士",
    });
    expect(looted.ok).toBe(true);
    const afterLoot = await getGameState(handle.db, created.game.slug);
    const keeper = afterLoot.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const carried = keeper?.items.find((item) => item.name === "浸血的灰袍碎片");
    expect(carried?.kind).toBe("material");
    // 换手不改组合：运行时掉落的材料始终是空组合。
    expect(carried?.components).toEqual([]);

    // 材料不声明使用词缀：`use` 的授权来自别的道具，但点名它会被逐件复核拦下。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "use",
        item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "浸血的灰袍碎片"),
        stage: "灰烬门廊",
      }),
    ).rejects.toThrow(/道具没有可用的使用词缀/);
  });

  it("外观与死亡计划都从同一段情景条件读尸体状态，环境只进条件推理", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体条件对齐测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const gate = (await getGameState(handle.db, created.game.slug)).world.stages.find(
      (stage) => stage.name === "灰烬门廊",
    );
    if (!gate) {
      throw new Error("缺少灰烬门廊");
    }
    const environment = gate.environment;
    const conditionText = "仰面倒在石阶上，肩头覆着一层从破窗飘进的灰。";

    const seen = { condition: [] as string[], appearance: [] as string[], drop: [] as string[] };
    const service: ChatCompletionService = {
      async complete(request) {
        const toolNames = (request.tools ?? []).map((tool) => tool.function.name);
        const submitCalls = (calls: { name: string; args: Record<string, unknown> }[]) => {
          const toolCalls = calls.map((call, index) => ({
            id: `${call.name}-${index}`,
            type: "function" as const,
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          }));
          return new ChatCompletionResult({
            request,
            aiMessage: { type: "ai", content: "", toolCalls },
            finishReason: "tool_calls",
            toolCalls,
          });
        };
        const submit = (name: string, args: Record<string, unknown>) =>
          submitCalls([{ name, args }]);
        if (toolNames.includes("submit_condition")) {
          seen.condition.push(request.inputMessage);
          return submit("submit_condition", { condition: conditionText });
        }
        if (toolNames.includes("finish_actor_death")) {
          seen.drop.push(request.inputMessage);
          return submitCalls([
            {
              name: "drop_materials",
              args: {
                items: [{ key: "ash-cloth", name: "积灰的布片", look: "边角焦黑。" }],
              },
            },
            { name: "finish_actor_death", args: {} },
          ]);
        }
        seen.appearance.push(request.inputMessage);
        return submit("submit_appearance", { appearance: CORPSE_APPEARANCE });
      },
    };

    // 修士两刀才死：第一刀压血线，第二刀触发宣布与收尾。
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    const hit = await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);
    expect(declaredNames(hit.deaths ?? [])).toEqual(["提灯修士"]);
    expect(failureReasons(hit.deaths ?? [], "appearance")).toEqual([]);
    expect(failureReasons(hit.deaths ?? [], "drop")).toEqual([]);

    expect(seen.condition).toHaveLength(1);
    expect(seen.condition[0]).toContain(environment);
    expect(seen.appearance).toHaveLength(1);
    expect(seen.drop).toHaveLength(1);
    for (const input of [...seen.appearance, ...seen.drop]) {
      expect(input).toContain(conditionText);
      expect(input).not.toContain(environment);
    }
    expect(seen.drop[0]).not.toContain("你所在舞台");

    const state = await getGameState(handle.db, created.game.slug);
    const corpse = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.conditions?.text).toBe(conditionText);
    expect(corpse?.appearance.text).toBe(CORPSE_APPEARANCE);
    expect(corpse?.droppedItems.some((item) => item.name === "积灰的布片")).toBe(true);
  });

  it("没有死亡动作的死者跳过死亡计划，条件与外观照常落账", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "提灯修士"
          ? {
              ...actor,
              actions: actor.actions.filter((action) => action !== "drop_materials"),
            }
          : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无掉落动作测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new DropService([
      { key: "unexpected-bone", name: "不该出现的骨片", look: "这具尸体不该留下它。" },
    ]);
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    const hit = await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);

    expect(declaredNames(hit.deaths ?? [])).toEqual(["提灯修士"]);
    expect(hit.deaths?.[0]?.settlement?.dropped).toEqual([]);
    expect(failureReasons(hit.deaths ?? [], "appearance")).toEqual([]);
    expect(failureReasons(hit.deaths ?? [], "drop")).toEqual([]);
    expect(service.inputs.some((input) => input.includes("死亡计划"))).toBe(false);

    const corpse = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.conditions?.text).toBe("仰面倒在石阶上。灰袍翻起一角。指缝里嵌着冷灰。");
    expect(corpse?.appearance.text).toBe(CORPSE_APPEARANCE);
    expect(corpse?.droppedItems.filter((item) => item.kind === "material")).toEqual([]);
  });

  it("关掉死亡计划时收尾照跑：条件与外观写成，报告 dropped 为空，随身道具不多材料", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "关闭掉落测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new DropService([
      { key: "unexpected-bone", name: "不该出现的骨片", look: "这具尸体不该留下它。" },
    ]);
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    const hit = await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service, {
      drop: null,
    });

    expect(declaredNames(hit.deaths ?? [])).toEqual(["提灯修士"]);
    // 收尾照跑：有收尾段，掉落为空不算失败。
    expect(hit.deaths?.[0]?.settlement?.dropped).toEqual([]);
    expect(failureReasons(hit.deaths ?? [], "drop")).toEqual([]);
    expect(failureReasons(hit.deaths ?? [], "appearance")).toEqual([]);
    // 掉落那一步没有调模型。
    expect(service.inputs.some((input) => input.includes("死亡计划"))).toBe(false);

    const corpse = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.appearance.text).toBe(CORPSE_APPEARANCE);
    expect(corpse?.droppedItems.filter((item) => item.kind === "material")).toEqual([]);
  });

  it("同 key 同类的材料并进已有行并拼接组合", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "掉落合并测试局",
      world: TEST_WORLD,
    });
    const monk = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await writeDroppedItems(handle.db, created.game.id, monk.id, [
      {
        key: "ash-bone",
        name: "灰烬骨片",
        look: "碎得只剩边角。",
        kind: "material",
        count: 1,
      },
    ]);
    const existing = [
      {
        key: "ash-flake",
        name: "灰烬薄片",
        look: "薄得像纸。",
        kind: "material" as const,
        count: 2,
        components: [],
      },
    ];
    await handle.db
      .update(droppedItems)
      .set({ components: existing })
      .where(and(eq(droppedItems.actorId, monk.id), eq(droppedItems.key, "ash-bone")));
    await writeDroppedItems(handle.db, created.game.id, monk.id, [
      {
        key: "ash-bone",
        name: "灰烬骨片",
        look: "碎得只剩边角。",
        kind: "material",
        count: 2,
      },
    ]);

    const after = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const rows = after?.droppedItems.filter((item) => item.key === "ash-bone") ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.count).toBe(3);
    expect(rows[0]?.look).toBe("碎得只剩边角。");
    expect(rows[0]?.components).toEqual(existing);
  });

  it("同 key 但内容不同的材料各自成行", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "掉落同类分列测试局",
      world: TEST_WORLD,
    });
    const monk = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await writeDroppedItems(handle.db, created.game.id, monk.id, [
      {
        key: "ash-bone",
        name: "灰烬骨片",
        look: "碎得只剩边角。",
        kind: "material",
        count: 1,
      },
    ]);
    await writeDroppedItems(handle.db, created.game.id, monk.id, [
      {
        key: "ash-bone",
        name: "灰烬骨片",
        look: "另一段描述。",
        kind: "material",
        count: 2,
      },
    ]);

    const after = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const rows = after?.droppedItems.filter((item) => item.key === "ash-bone") ?? [];
    expect(rows).toHaveLength(2);
    expect(rows.map((item) => [item.look, item.count]).sort()).toEqual([
      ["另一段描述。", 2],
      ["碎得只剩边角。", 1],
    ]);
  });

  it("不同 key 不同名的材料各自成行并存", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "掉落并存测试局",
      world: TEST_WORLD,
    });
    const monk = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await writeDroppedItems(handle.db, created.game.id, monk.id, [
      {
        key: "ash-bone",
        name: "灰烬骨片",
        look: "碎得只剩边角。",
        kind: "material",
        count: 1,
      },
      {
        key: "pitch-resin",
        name: "松脂块",
        look: "黏手，遇热就软。",
        kind: "material",
        count: 2,
      },
    ]);

    const after = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const rows = after?.droppedItems.filter((item) => item.kind === "material") ?? [];
    expect(rows.map((item) => [item.key, item.name, item.count])).toEqual([
      ["ash-bone", "灰烬骨片", 1],
      ["pitch-resin", "松脂块", 2],
    ]);
  });

  it("运行时 key 与名字不得占用另一个已有道具定义", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "掉落定义冲突测试局",
      world: TEST_WORLD,
    });
    const monk = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    const base = {
      name: "铅封提灯",
      look: "灯罩外缠着三道铅封。",
      kind: "material" as const,
      count: 1,
    };
    await expect(
      writeDroppedItems(handle.db, created.game.id, monk.id, [
        { ...base, key: "lead-lantern-copy" },
      ]),
    ).rejects.toThrow(/道具名/);
    await expect(
      writeDroppedItems(handle.db, created.game.id, monk.id, [
        { ...base, key: "lead-lantern", name: "另一盏提灯" },
      ]),
    ).rejects.toThrow(/key/);
    const after = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(after?.droppedItems.filter((item) => item.kind === "material")).toEqual([]);
  });

  it("模型直接终结空死亡计划时算成功，不写任何材料", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无掉落测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    const result = await runDeathPlan(
      handle.db,
      created.game.slug,
      "提灯修士",
      new DropService([]),
    );
    expect(result.ok).toBe(true);
    expect(result.plan.actions).toEqual([]);
    const after = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(after?.droppedItems.filter((item) => item.kind === "material")).toEqual([]);
  });

  it("未调用终结工具的死亡计划作废，不写材料", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "未终结死亡计划测试局",
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    const service: ChatCompletionService = {
      async complete(request) {
        const toolCalls = [
          {
            id: "drop-1",
            type: "function" as const,
            function: {
              name: "drop_materials",
              arguments: JSON.stringify({
                items: [{ key: "ash-bone", name: "灰烬骨片", look: "碎得只剩边角。" }],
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
      },
    };
    const result = await runDeathPlan(handle.db, created.game.slug, "提灯修士", service);
    expect(result.ok).toBe(false);
    expect(result.plan.actions).toEqual([]);
    expect(result.reason).toBeDefined();
  });

  it("落账冲突时整批拒绝，死亡宣布不受影响", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "非法掉落测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new DropService([
      { key: "lead-lantern-copy", name: "铅封提灯", look: "灯罩外缠着三道铅封。" },
    ]);
    // 修士 HP 10、一刀 3：第一刀不死，第二刀才触发宣布与收尾。
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    const hit = await strike(handle.db, created.game.slug, "守烬人", "提灯修士", service);
    expect(declaredNames(hit.deaths ?? [])).toEqual(["提灯修士"]);
    expect(hit.deaths?.[0]?.settlement?.dropped).toEqual([]);
    expect(failureReasons(hit.deaths ?? [], "drop")).toEqual([
      { actorName: "提灯修士", reason: expect.any(String) },
    ]);

    const monk = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.droppedItems.filter((item) => item.kind === "material")).toEqual([]);
  });

  it("没有外观服务时不跑掉落：只有宣布这一步", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "离线死亡测试局",
      world: { ...TEST_WORLD, actors: TEST_WORLD.actors.map((actor) => ({ ...actor, hp: 0 })) },
    });
    const settlements = (await declareDeaths(handle.db, created.game.slug)).deaths;
    expect(declaredNames(settlements).length).toBeGreaterThan(0);
    expect(settlements.flatMap(({ settlement }) => settlement?.dropped ?? [])).toEqual([]);
    expect(failureReasons(settlements, "drop")).toEqual([]);
  });
});
