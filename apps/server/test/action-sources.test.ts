import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCleaveTool, parseCleave } from "../src/game/actions/actor/cleave";
import { buildFitTool, parseFit } from "../src/game/actions/actor/fit";
import { buildStrikeTool, parseStrike } from "../src/game/actions/actor/strike";
import {
  AFFIX_TRIGGER_RULES,
  triggerAlwaysHits,
  triggerDamageAllowedAt,
  triggerTargetsActor,
} from "../src/game/actions/affix-triggers";
import { allowedActionKinds } from "../src/game/actions/availability";
import {
  ACTION_KINDS,
  ACTION_PHASES,
  actionPhaseOf,
  actionsInPhase,
  carriedActionsForKind,
  DEATH_ACTION_KINDS,
  STAGE_ACTION_KINDS,
} from "../src/game/actions/catalog";
import { itemChoiceOf } from "../src/game/item-state/choice";
import { toItemState } from "../src/game/item-state/project";
import {
  type ActionGrant,
  actionGrants,
  actionMaxTargets,
  carriedActions,
  equippedItemActions,
  grantsForKind,
  heldActions,
  heldItemActions,
  itemAffordances,
  selectActionGrant,
} from "../src/game/item-state/slots";
import { signatureSeqOf } from "../src/game/kernel/addressing/refs";
import { AFFIX_TRIGGER_KINDS, itemsWithTrigger } from "../src/game/kernel/affixes";
import { actorInnateActions } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { TEST_WORLD } from "./test-world";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { runAgentTurn } from "../src/game/agents/actor-turn/turn";
import { createGameWithoutActorControls } from "./engine-game";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const blade = (overrides: Partial<Parameters<typeof toItemState>[0]> = {}) =>
  toItemState({
    id: "item-blade",
    seq: 1,
    key: "cracked-blade",
    name: "裂齿短刃",
    look: "刃口崩了三处。",
    kind: "weapon",
    count: 1,
    stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 3, block: 0 },
    actions: ["strike", "cleave"],
    maxTargets: 2,
    ...overrides,
  });

describe("action sources", () => {
  it("merges skill actions into the innate list", () => {
    const actor = {
      actions: ["say", "wait"] as const,
      proficiencies: [
        { key: "a", name: "甲", description: "一。", actions: ["examine", "steal"] as const },
        { key: "b", name: "乙", description: "二。", actions: ["give", "loot"] as const },
      ],
    };
    // 内容校验负责唯一性；物化只做并集，不替内容去重。
    expect(actorInnateActions(actor)).toEqual(["say", "wait", "examine", "steal", "give", "loot"]);
    expect(actorInnateActions({ actions: ["say"] })).toEqual(["say"]);
    // 固有动作没有隐藏默认值；`wait` 由引擎无条件授予，与声明无关。
    expect(actorInnateActions({ actions: [] })).toEqual([]);
    expect(allowedActionKinds([])).toEqual(["wait"]);
  });

  it("触发语义表覆盖全部触发，且字段与实际判定一致", () => {
    expect(Object.keys(AFFIX_TRIGGER_RULES).sort()).toEqual([...AFFIX_TRIGGER_KINDS].sort());
    expect(triggerTargetsActor("strike")).toBe(true);
    expect(triggerTargetsActor("use")).toBe(true);
    expect(triggerTargetsActor("fit")).toBe(false);
    expect(triggerAlwaysHits("strike")).toBe(true);
    expect(triggerAlwaysHits("cleave")).toBe(true);
    expect(triggerAlwaysHits("use")).toBe(false);
    expect(triggerAlwaysHits("fit")).toBe(false);
    // 伤害只落在角色：use 不能借舞台避开，fit 本来就指不到角色。
    expect(triggerDamageAllowedAt("use", "actor")).toBe(true);
    expect(triggerDamageAllowedAt("use", "stage")).toBe(false);
    expect(triggerDamageAllowedAt("fit", "actor")).toBe(false);
  });

  it("死亡动作只作声明，不进角色回合可用动作与工具", () => {
    expect(allowedActionKinds(["drop_materials"])).toEqual(["wait"]);
    expect(allowedActionKinds(["say", "drop_materials"])).toEqual(["say", "wait"]);
    expect(ACTION_KINDS).not.toContain("drop_materials");
  });

  it("每个动作都标了执行阶段，规划阶段只取本阶段的动作", () => {
    const kinds = [...ACTION_KINDS, ...DEATH_ACTION_KINDS, ...STAGE_ACTION_KINDS, "notify_stage"];
    expect(Object.keys(ACTION_PHASES).sort()).toEqual([...kinds].sort());
    expect(actionsInPhase(ACTION_KINDS, "actor-turn")).toEqual([...ACTION_KINDS]);
    expect(actionsInPhase(DEATH_ACTION_KINDS, "death")).toEqual([...DEATH_ACTION_KINDS]);
    expect(actionsInPhase(STAGE_ACTION_KINDS, "stage-turn")).toEqual([...STAGE_ACTION_KINDS]);
    expect(actionsInPhase(["notify_stage"], "world-turn")).toEqual(["notify_stage"]);
    expect(actionsInPhase(ACTION_KINDS, "death")).toEqual([]);
    expect(actionPhaseOf("drop_materials")).toBe("death");
  });

  it("reports where each carried action comes from", () => {
    const actor = { equipment: { weapon: 1 }, items: [blade()] };
    const grants: ActionGrant[] = carriedActions(actor);
    expect(grants).toEqual([
      {
        kind: "strike",
        carrier: "slot",
        slot: "weapon",
        itemId: "item-blade",
        itemSeq: 1,
        itemName: "裂齿短刃",
        maxTargets: 2,
      },
      {
        kind: "cleave",
        carrier: "slot",
        slot: "weapon",
        itemId: "item-blade",
        itemSeq: 1,
        itemName: "裂齿短刃",
        maxTargets: 2,
      },
    ]);
    expect(equippedItemActions(actor)).toEqual(["strike", "cleave"]);
    expect(grantsForKind(grants, "cleave")).toEqual([grants[1]]);
    // 自身信息里的单件道具授予状态与这里同源。
    expect(itemAffordances(actor, blade())).toEqual([
      { kind: "strike", borrowedAs: "slot", active: true },
      { kind: "cleave", borrowedAs: "slot", active: true },
    ]);
    expect(itemAffordances({ equipment: {}, items: [blade()] }, blade())).toEqual([
      { kind: "strike", borrowedAs: "slot", active: false },
      { kind: "cleave", borrowedAs: "slot", active: false },
    ]);
    // 标为 active 的动作必须真的在 allowed 里；未穿戴时不能混进 allowed。
    const allowed = allowedActionKinds([], actionGrants(actor));
    expect(allowed).toEqual(expect.arrayContaining(["strike", "cleave"]));
    expect(allowedActionKinds([], actionGrants({ equipment: {}, items: [blade()] }))).toEqual([
      "wait",
    ]);
    // 上限属于那把武器，不属于动作本身。
    expect(actionMaxTargets(grants, "cleave")).toBe(2);
    expect(actionMaxTargets(grants, "strike")).toBe(2);
    // 没有携带者时回落到 1（此时也不会授权）。
    expect(actionMaxTargets(actionGrants({ equipment: {}, items: [] }), "cleave")).toBe(1);
    // 固有动作也有一条：上限是「指向几个目标」的通用形状，不属于某个动作名。
    expect(actionMaxTargets([], "say")).toBe(1);
    // 持有携带不贡献上限：`use` / `fit` 写不进 `actions`，内容校验也就不会让它们带 `maxTargets`。
    const whistle = toItemState({
      id: "item-whistle",
      seq: 2,
      key: "test-whistle",
      name: "测试骨哨",
      look: "一只磨得发亮的骨哨。",
      kind: "special",
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
      maxTargets: 3,
      affixes: {
        use: [
          {
            key: "blow",
            name: "吹响",
            content: "哨声在灰里传得很远。",
            mode: "static" as const,
            ops: [],
          },
        ],
      },
    });
    expect(actionMaxTargets(actionGrants({ equipment: {}, items: [whistle] }), "use")).toBe(1);
  });

  it("keeps every grant when weapon and accessory both provide strike", () => {
    const accessory = toItemState({
      id: "item-ring",
      seq: 2,
      name: "骨戒",
      look: "一枚磨白了的骨戒。",
      kind: "accessory",
      participatesInAppearance: true,
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
      actions: ["strike", "cleave"],
      maxTargets: 3,
    });
    const actor = { equipment: { weapon: 1, accessory: 2 }, items: [blade(), accessory] };
    const grants = actionGrants(actor);
    expect(grantsForKind(grants, "strike").map((grant) => [grant.itemSeq, grant.itemName])).toEqual(
      [
        [1, "裂齿短刃"],
        [2, "骨戒"],
      ],
    );
    expect(
      grantsForKind(grants, "cleave").map((grant) => [grant.itemSeq, grant.maxTargets]),
    ).toEqual([
      [1, 2],
      [2, 3],
    ]);
    expect(allowedActionKinds([], grants)).toEqual(["wait", "strike", "cleave"]);
    expect(actionMaxTargets(grants, "cleave")).toBe(3);
    expect(() => selectActionGrant(grants, "strike", undefined, "测试角色")).toThrow(
      "有多件道具提供 strike",
    );
    expect(selectActionGrant(grants, "strike", 2, "测试角色").itemName).toBe("骨戒");

    const targets = [signatureSeqOf(2)];
    const strikeTool = buildStrikeTool(targets, grants);
    expect(strikeTool.function.parameters.required).toEqual(["itemSeq", "targetSignatureSeq"]);
    expect(
      (strikeTool.function.parameters.properties as Record<string, unknown>).itemSeq,
    ).toMatchObject({ enum: [1, 2] });
    expect(
      (
        (strikeTool.function.parameters.properties as Record<string, unknown>).itemSeq as {
          description?: string;
        }
      ).description,
    ).toContain("骨戒（道具序号 2）");
    expect(strikeTool.function.description).toContain("多件");
    const cleaveTool = buildCleaveTool(targets, 2, grants);
    expect(cleaveTool.function.parameters.required).toEqual(["itemSeq", "targets"]);
    expect(
      (cleaveTool.function.parameters.properties as Record<string, unknown>).targets,
    ).toMatchObject({ maxItems: 3 });

    // 单一来源：itemSeq 可省略，描述直接写出来源。
    const single = buildStrikeTool(targets, grantsForKind(grants, "strike").slice(0, 1));
    expect(single.function.parameters.required).toEqual(["targetSignatureSeq"]);
    expect(single.function.description).toContain("武器 · 裂齿短刃（道具序号 1）");
    expect(parseStrike({ targetSignatureSeq: targets[0], itemSeq: 2 })).toEqual({
      kind: "strike",
      targetSignatureSeq: targets[0],
      itemSeq: 2,
    });
    expect(parseCleave({ targets, itemSeq: 2 })).toEqual({
      kind: "cleave",
      targetSignatureSeqs: targets,
      itemSeq: 2,
    });
  });

  it("only grants what the carrier table allows", () => {
    // 绕过内容校验直接构造：非武器行就算写了动作，携带者表也不会放出授权。
    const apron = toItemState({
      id: "item-apron",
      seq: 2,
      name: "尸布围裙",
      look: "浸过石灰的粗布围裙。",
      kind: "armor",
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 1 },
      actions: ["cleave"],
      maxTargets: 3,
    });
    const actor = { equipment: { armor: 2 }, items: [apron] };
    expect(carriedActions(actor)).toEqual([]);
    expect(equippedItemActions(actor)).toEqual([]);
    expect(grantsForKind(actionGrants(actor), "cleave")).toEqual([]);
    expect(actionMaxTargets(actionGrants(actor), "cleave")).toBe(1);
  });

  // 双用途武器：既借 strike 又借 use。
  const useAffix = {
    key: "unlock",
    name: "开锁",
    content: "钥匙插进锁孔",
    ops: [
      {
        kind: "observe" as const,
        template: [
          { ref: "item" as const },
          { text: "插进" },
          { ref: "targetItem" as const },
          { text: "，干蜡裂开。" },
        ],
      },
    ],
  };
  const dual = blade({ affixes: { use: [useAffix] } });

  it("borrows use from any item that declares it, equipped or not", () => {
    const armed = { equipment: { weapon: 1 }, items: [dual] };
    expect(heldActions(armed)).toEqual([
      {
        kind: "use",
        carrier: "held",
        itemId: "item-blade",
        itemSeq: 1,
        itemName: "裂齿短刃",
        maxTargets: 1,
      },
    ]);
    expect(itemAffordances(armed, dual)).toEqual([
      { kind: "strike", borrowedAs: "slot", active: true },
      { kind: "cleave", borrowedAs: "slot", active: true },
      { kind: "use", borrowedAs: "held", active: true },
    ]);
    expect(allowedActionKinds([], actionGrants(armed))).toEqual(
      expect.arrayContaining(["strike", "cleave", "use"]),
    );
    expect(heldItemActions(armed)).toEqual(["use"]);
    expect(equippedItemActions(armed)).toEqual(["strike", "cleave"]);
    // `use` 是持有携带，不是槽位授予源，也不读道具的 maxTargets。
    expect(grantsForKind(carriedActions(armed), "use")).toEqual([]);
    expect(actionMaxTargets(actionGrants(armed), "use")).toBe(1);

    const sheathed = { equipment: {}, items: [dual] };
    expect(heldItemActions(sheathed)).toEqual(["use"]);
    expect(equippedItemActions(sheathed)).toEqual([]);

    // 没有词缀就不借出 use：来源是那件道具自己的声明，不是它的大类。
    const plain = { equipment: {}, items: [blade()] };
    expect(heldActions(plain)).toEqual([]);
  });

  it("borrows fit from an item that declares it", () => {
    // 槽位动作仍只看大类与 actions；fit 与 use 一样由持有词缀借出。
    expect(carriedActionsForKind("special")).toEqual([]);
    expect(carriedActionsForKind("weapon")).toEqual(["strike", "cleave"]);
    expect(carriedActionsForKind("accessory")).toEqual(["strike", "cleave"]);

    const fitAffix = {
      key: "unlock",
      name: "开锁",
      content: "钥匙插进锁孔",
      ops: [
        {
          kind: "observe" as const,
          template: [
            { ref: "item" as const },
            { text: "插进" },
            { ref: "targetItem" as const },
            { text: "，干蜡裂开。" },
          ],
        },
      ],
    };
    const key = toItemState({
      id: "item-key",
      seq: 3,
      name: "测试钥匙",
      look: "铸铁的测试钥匙。",
      kind: "special",
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
      affixes: { fit: [fitAffix] },
    });
    // 带 affixes.fit 的道具借出 fit；不带词缀的道具不借出。
    expect(itemsWithTrigger([key], "fit")).toEqual([key]);
    expect(itemsWithTrigger([blade()], "fit")).toEqual([]);
    expect(heldActions({ equipment: {}, items: [key] })).toEqual([
      {
        kind: "fit",
        carrier: "held",
        itemId: "item-key",
        itemSeq: 3,
        itemName: "测试钥匙",
        maxTargets: 1,
      },
    ]);
    expect(heldItemActions({ equipment: {}, items: [key] })).toEqual(["fit"]);
    expect(heldItemActions({ equipment: {}, items: [blade()] })).toEqual([]);

    const scenery = [{ seq: 9 as never, name: "木门" }];
    const sceneryTool = buildFitTool([itemChoiceOf(key)], scenery);
    expect(sceneryTool.function.parameters).toMatchObject({
      properties: { itemSeq: { enum: [key.seq] }, targetItemSeq: { enum: [9] } },
      required: ["itemSeq", "targetItemSeq"],
    });
    expect(() => parseFit({})).toThrow("itemSeq");
    expect(() => parseFit({ itemSeq: key.seq })).toThrow("targetItemSeq");
    expect(parseFit({ itemSeq: key.seq, targetItemSeq: 9 })).toEqual({
      kind: "fit",
      itemSeq: key.seq,
      targetItemSeq: 9,
    });
  });

  it("merges engine, innate, slot and held actions in a fixed order", () => {
    const actor = { equipment: { weapon: 1 }, items: [blade()] };
    const allowed = allowedActionKinds(["say", "move", "wait", "brawl"], actionGrants(actor));
    // 顺序由 ACTION_KINDS 决定：strike / cleave 排在 wait 与 brawl 之间。
    expect(allowed).toEqual(["say", "move", "wait", "strike", "cleave", "brawl"]);
    expect(allowedActionKinds(["say", "brawl"])).toEqual(["say", "wait", "brawl"]);

    // 持有携带独立成一路：use / fit 的位置由 ACTION_KINDS 决定。
    const gateKey = toItemState({
      id: "item-key",
      seq: 2,
      name: "测试钥匙",
      look: "铸铁的测试钥匙。",
      kind: "special",
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
      affixes: { use: [useAffix] },
    });
    const armed = { equipment: { weapon: 1 }, items: [blade(), gateKey] };
    expect(allowedActionKinds(["say", "brawl"], actionGrants(armed))).toEqual([
      "say",
      "wait",
      "strike",
      "cleave",
      "brawl",
      "use",
    ]);
  });
});

/** 只记录本回合任务提示词，然后提交一个 wait。 */
class PromptCaptureService implements ChatCompletionService {
  tools: readonly import("../src/llm/types").ToolDefinition[] = [];
  input = "";

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools ?? [];
    this.input = request.inputMessage;
    const toolCalls: ToolCall[] = [
      { id: randomUUID(), type: "function", function: { name: "wait", arguments: "{}" } },
      {
        id: randomUUID(),
        type: "function",
        function: { name: "finish_actor_turn", arguments: "{}" },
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

describe.skipIf(!testDatabaseUrl)("unarmed action options", () => {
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

  const promptFor = async (world: typeof TEST_WORLD, actorRef: string, name: string) => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world,
    });
    const service = new PromptCaptureService();
    await runAgentTurn(handle.db, created.game.slug, actorRef, service);
    return service;
  };

  it("tells an armed actor nothing about being unarmed", async () => {
    const service = await promptFor(TEST_WORLD, "守烬人", "持械提示测试局");
    expect(service.tools.map((tool) => tool.function.name)).toContain("strike");
    expect(service.input).not.toContain("近战只能用 brawl");
  });

  it("points an unarmed actor at brawl without granting it", async () => {
    const unarmed = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, equipment: {} } : actor,
      ),
    };
    const service = await promptFor(unarmed, "守烬人", "空手提示测试局");
    // 能力面：提示词说明只能用 brawl，工具列表则如实收走武器动作。
    expect(service.input).toContain("当前没有能出手的武器：近战只能用 brawl");
    expect(service.tools.map((tool) => tool.function.name)).not.toContain("strike");
    expect(service.tools.map((tool) => tool.function.name)).not.toContain("cleave");
    expect(service.tools.map((tool) => tool.function.name)).toContain("brawl");
  });

  it("states that an actor with neither weapon nor brawl cannot use a weapon action", async () => {
    const weaponless = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              equipment: {},
              actions: actor.actions.filter((action) => action !== "brawl"),
              items: actor.items.filter((item) => item.kind !== "weapon"),
            }
          : actor,
      ),
    };
    const service = await promptFor(weaponless, "守烬人", "无攻击手段提示测试局");
    // 引擎不会因为空手就授予 brawl：没有这一条固有动作就真的没有攻击方式。
    expect(service.input).toContain("本回合无法发起攻击");
    expect(service.tools.map((tool) => tool.function.name)).not.toContain("brawl");
  });

  it("shows the cleave cap of the carrier that grants it", async () => {
    const hammer = {
      key: "test-hammer",
      name: "测试重锤",
      look: "一把沉甸甸的测试重锤。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 4, block: 0 },
      actions: ["strike", "cleave"] as const,
      maxTargets: 2,
      affixes: {
        strike: [
          {
            key: "test-hammer-hit",
            name: "测试锤击",
            content: "造成 {{actor.damage}} 点伤害",
            ops: [
              { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
            ],
          },
        ],
        cleave: [
          {
            key: "test-hammer-sweep",
            name: "测试横扫",
            content: "造成 {{actor.damage}} 点伤害",
            ops: [
              { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
            ],
          },
        ],
      },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              equipment: { ...actor.equipment, weapon: "test-hammer" },
              items: [...actor.items.filter((item) => item.kind !== "weapon"), hammer],
            }
          : actor,
      ),
    };
    const service = await promptFor(world, "守烬人", "横扫提示测试局");
    const cleave = service.tools.find((tool) => tool.function.name === "cleave");
    expect(cleave).toBeDefined();
    expect(cleave?.function.parameters.properties).toMatchObject({
      targets: { maxItems: 2 },
    });
  });
});
