import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorSignatureNames, actors, appearances } from "../src/db/schema";
import { appearanceKey } from "../src/game/agents/appearance/key";
import { buildAppearanceFormula, parseAppearance } from "../src/game/agents/appearance/prompt";
import type {
  AppearanceRenderer,
  AppearanceRenderInput,
} from "../src/game/agents/appearance/types";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { ActorState } from "../src/game/kernel/actor-state";
import { type StatusEffectInput, toStatusEffect } from "../src/game/kernel/status-effects";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { setActorConcealed, setActorStatusEffects } from "../src/game/persistence/actors";
import { listGameMessages } from "../src/game/persistence/game-messages";
import { advanceAppearance, rebuildAppearance, updateAppearance } from "../src/game-ops/appearance";
import { declareDeaths } from "../src/game-ops/death-declare";
import { emptyTurn, submitPlayerAction } from "../src/game-ops/play";
import { completeRoundOp, createRoundOp } from "../src/game-ops/round";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { actorItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";
import { expectSignatureInvariants } from "./signature-invariants";
import { silentService } from "./silent-service";
import { allowAllDialogue } from "./test-dialogue-judge";
import { TEST_WORLD } from "./test-world";

const TEST_KEY = {
  key: "test-key",
  name: "测试钥匙",
  look: "铸铁的测试钥匙。",
  kind: "special" as const,
  count: 1,
};

const TEST_CHARM = {
  key: "test-charm",
  name: "测试护符",
  look: "挂在颈间的一枚测试护符。",
  kind: "accessory" as const,
  participatesInAppearance: true,
  count: 1,
};

const APPEARANCE_WORLD = {
  ...TEST_WORLD,
  signatureNames: (TEST_WORLD.signatureNames ?? []).filter(
    (row) => !(row.observer === "lantern-monk" && row.subject === "silent-scribe"),
  ),
  actors: TEST_WORLD.actors.map((actor) => {
    if (actor.name === "守烬人") {
      return { ...actor, items: [...actor.items, TEST_KEY] };
    }
    if (actor.name === "缄默抄经人") {
      return {
        ...actor,
        stageKey: "gate",
        equipment: { ...actor.equipment, accessory: "test-charm" },
        items: [...actor.items, TEST_CHARM],
      };
    }
    return actor;
  }),
};

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe("appearance input", () => {
  it("allows # text but rejects known actor names", () => {
    expect(() => parseAppearance({ appearance: "粗布上沾着石灰。" })).not.toThrow();
    expect(() => parseAppearance({ appearance: "#12 站在门口。" })).not.toThrow();
    // 舞台与道具的名字是公共标签，写进外观的描述本身不算泄漏。
    expect(() => parseAppearance({ appearance: "提灯修士倒在门口。" })).not.toThrow();
    expect(() => parseAppearance({ appearance: "提灯修士倒在门口。" }, ["提灯修士"])).toThrow(
      "不能包含角色名",
    );
  });

  it("worn input reads look and leaves description out", () => {
    const actor = {
      signature: { form: "人类:中等身量。" },
      statusEffects: [],
      equipment: { weapon: 1 },
      items: [
        {
          id: "w1",
          seq: 1,
          key: "blade",
          name: "短刃",
          look: "窄刃，刃口有几处豁口。",
          description: "刀柄里藏着暗格。",
          kind: "weapon",
          affixes: {},
          actions: ["strike"],
          stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 2, block: 0 },
          maxTargets: 1,
          count: 1,
        },
      ],
    } as unknown as ActorState;
    const formula = buildAppearanceFormula(actor, { kind: "statusEffects" });
    expect(formula.worn).toEqual([
      {
        slot: "weapon",
        itemId: "w1",
        name: "短刃",
        kind: "weapon",
        look: "窄刃，刃口有几处豁口。",
      },
    ]);
    expect(formula.task).toContain("窄刃，刃口有几处豁口。");
    expect(formula.task).not.toContain("刀柄里藏着暗格。");
  });

  it("keys the snapshot by renderer as well as input", () => {
    const input = { styleHash: "style", inputMessage: "task" };
    expect(appearanceKey({ ...input, rendererId: "llm:a" })).not.toBe(
      appearanceKey({ ...input, rendererId: "llm:b" }),
    );
    expect(appearanceKey({ ...input, rendererId: "llm:a" })).toBe(
      appearanceKey({ ...input, rendererId: "llm:a" }),
    );
  });
});

/** 只提交一个外观，并记录本次看到的外观观察。 */
class AppearanceService implements ChatCompletionService {
  observation = "";
  systemPrompt = "";
  calls = 0;

  constructor(private readonly appearance: string) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    this.observation = request.inputMessage;
    this.systemPrompt = request.messages[0]?.content ?? "";
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({ appearance: this.appearance }),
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

/** 文本随穿戴变化的假服务：用来验证「穿 / 脱 / 穿」每次都广播。 */
class WornAwareAppearanceService implements ChatCompletionService {
  calls = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    const text = request.inputMessage.includes("旧羊毛斗篷")
      ? "披着旧羊毛斗篷，手背沾着新土。"
      : "只穿旧衬衣，手背沾着新土。";
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({ appearance: text }),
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

/** 文本随「淋湿」这一条效果变化的假服务：到期前后必须写出两段不同的样子。 */
class EffectAwareAppearanceService implements ChatCompletionService {
  calls = 0;
  observation = "";

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    this.observation = request.inputMessage;
    const text = request.inputMessage.includes("淋湿")
      ? "披着旧衬衣，靴口一圈深色。"
      : "披着旧衬衣，靴口是干的。";
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({ appearance: text }),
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

describe.skipIf(!testDatabaseUrl)("appearance fusion", () => {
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

  it("recomputes appearance from form, worn equipment and memory after changing equipment", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观融合测试局",
      world: APPEARANCE_WORLD,
    });
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.appearance.text).toContain("斗篷");

    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new AppearanceService("只穿旧衬衣，手背沾着新土。");
    // 先撞一次拒绝：已经穿着的那件再穿一次不落账、不烧回合，也不该碰外观。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "equip",
        item: [await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷")],
      }),
    ).rejects.toThrow("已经穿着这件道具");
    // 换装是普通回合：确认后当回合补一次外观推理。
    const result = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", slot: "armor" }] },
      { service, inferenceService: service },
    );

    expect(result.ok).toBe(true);
    // 外观变化通知到舞台：这个回合要求补一次舞台回合。
    expect(result.needsStage).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.observation).toContain("人类:");
    // 世界前提在 actor 的宪法里，任务输入不重复下发。
    expect(service.systemPrompt).toContain(TEST_WORLD.worldPremise);
    expect(service.observation).not.toContain(TEST_WORLD.worldPremise);
    expect(service.observation).not.toContain("旧羊毛斗篷");

    const state = await getGameState(handle.db, created.game.slug);
    const updated = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(updated?.appearance.text).toBe("只穿旧衬衣，手背沾着新土。");
    expect(updated?.equipment.armor).toBeUndefined();
    if (!updated) {
      throw new Error("缺少守烬人");
    }

    const rows = await handle.db
      .select()
      .from(appearances)
      .where(eq(appearances.signatureId, updated.signature.id))
      .orderBy(asc(appearances.createdAt));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.source).toBe("seed");
    expect(rows[0]?.supersededAt).not.toBeNull();
    const equipmentRow = rows[1];
    expect(equipmentRow?.source).toBe("runtime");
    expect(equipmentRow?.supersededAt).toBeNull();
    const input = equipmentRow?.input;
    if (input?.source !== "runtime") {
      throw new Error("缺少运行时外观输入快照");
    }
    expect(input.form).toContain("人类:");
    // 快照是锁定公式的四个分量：被卸下的穿戴不在其中，动态那一格来自状态效果。
    expect(input.worn).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ name: "旧羊毛斗篷" })]),
    );
    expect(input.inputMessage).toContain("## 当前穿戴");
    expect(input.inputMessage).not.toContain("旧羊毛斗篷");
    expect(input.visibleState).toEqual({ kind: "statusEffects" });
    expect(input.reused).toBe(false);
    expect(input.key).toBe(equipmentRow?.key);
    expect(input.model).toBeNull();

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    const systemPrompt = keeperMemory?.messages.find((message) => message.type === "system");
    expect(systemPrompt?.content).toContain("人类:");
    expect(systemPrompt?.content).not.toContain("只穿旧衬衣");

    await expectSignatureInvariants(
      handle.db,
      state.world.stages.flatMap((stage) => stage.actors).map((actor) => actor.id),
    );
  });

  it("落账成功但外观没做成时，结果里带着这段缺口", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观缺口测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    // 渲染器交回一段带真名的外观：引擎复核会拒，这一次外观就做不成。
    const service = new AppearanceService("守烬人站在门口。");

    const result = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", slot: "armor" }] },
      { service, inferenceService: service },
    );

    // 回合本身落了账，缺的只是外观这一段。
    expect(result.ok).toBe(true);
    expect(service.calls).toBeGreaterThan(0);
    // 缺口带一句原因（渲染器被拒时里面是「推理未完成」），不必匹配具体文案。
    expect(result.appearanceError).toBeTruthy();
    // 旧外观原样留着：没做成不等于把已知的样子抹掉。
    const state = await getGameState(handle.db, created.game.slug);
    expect(
      state.world.stages.flatMap((stage) => stage.actors).find((a) => a.name === "守烬人")
        ?.appearance.text,
    ).toContain("斗篷");
  });

  it("keeps one armor slot and one accessory slot", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "槽位收敛测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "缄默抄经人");
    const service = new AppearanceService("裹着发黄的布，测试护符垂在锁骨前。");
    const wear = async (itemNames: string[]) =>
      playerTurn(handle.db, created.game.slug, "缄默抄经人", {
        kind: "equip",
        item: await Promise.all(
          itemNames.map((name) => actorItemSeq(handle.db, created.game.slug, "缄默抄经人", name)),
        ),
      });

    // 已经穿着的那件再穿一次：拒绝，不白烧一个回合。
    await expect(wear(["测试护符"])).rejects.toThrow("已经穿着这件道具");

    // 护符声明了参与外观：先脱、再按名字穿回去，当回合补一次外观推理。
    await playerTurn(handle.db, created.game.slug, "缄默抄经人", {
      kind: "unequip",
      item: [await actorItemSeq(handle.db, created.game.slug, "缄默抄经人", "测试护符")],
    });
    expect(
      (
        await submitPlayerAction(
          handle.db,
          created.game.slug,
          "缄默抄经人",
          {
            actions: [
              {
                kind: "equip",
                item: await actorItemSeq(handle.db, created.game.slug, "缄默抄经人", "测试护符"),
              },
            ],
          },
          { service, inferenceService: service },
        )
      ).ok,
    ).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.observation).toContain("饰品：测试护符");

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "缄默抄经人");
    expect(actor?.equipment).toEqual({
      armor: actor?.items.find((item) => item.name === "无字经页")?.seq,
      accessory: actor?.items.find((item) => item.name === "测试护符")?.seq,
    });
  });

  it("keeps an accessory out of appearance when the content says so", async () => {
    // 同一个槽位、同一套引擎：这件饰品声明不参与外观，所以穿戴它不重算、不广播。
    const hiddenPump = {
      key: "hidden-pump",
      name: "胸口的铁泵",
      look: "贴在肋骨上的一枚小铁泵，隔着衣服看不出来。",
      kind: "accessory" as const,
      participatesInAppearance: false,
      count: 1,
    };
    const world = {
      ...APPEARANCE_WORLD,
      actors: APPEARANCE_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, items: [...actor.items, hiddenPump] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "隐藏饰品测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    // 先用一次运行时渲染把当前外观从 seed 行推进到公式快照，之后穿戴隐藏饰品才有可复用的 key。
    const seedRender = new AppearanceService("只穿旧衬衣，手背沾着新土。");
    await updateAppearance(handle.db, created.game.slug, "守烬人", { service: seedRender });
    expect(seedRender.calls).toBe(1);
    const service = new AppearanceService("不应被调用。");

    const hiddenEquip = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      {
        actions: [
          {
            kind: "equip",
            item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "胸口的铁泵"),
          },
        ],
      },
      { service, inferenceService: service },
    );
    expect(hiddenEquip.ok).toBe(true);
    expect(hiddenEquip.needsStage).toBe(false);
    expect(service.calls).toBe(0);
    expect(service.observation).toBe("");

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "守烬人");
    if (!actor) {
      throw new Error("缺少守烬人");
    }
    // 穿戴索引照常维护：它只是不进外观。
    expect(actor.equipment.accessory).toBe(
      actor.items.find((item) => item.name === "胸口的铁泵")?.seq,
    );
    expect(
      buildAppearanceFormula(actor, { kind: "statusEffects" }).worn.map(({ name }) => name),
    ).not.toContain("胸口的铁泵");

    // 卸下也一样：从头到尾没有外观推理，也不要求舞台回合。
    const hiddenUnequip = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", slot: "accessory" }] },
      { service, inferenceService: service },
    );
    expect(hiddenUnequip.ok).toBe(true);
    expect(hiddenUnequip.needsStage).toBe(false);
    expect(service.calls).toBe(0);
  });

  it("recomputes when a visible accessory is replaced by a hidden one", async () => {
    // 换下来那件参与外观：即使新穿的是看不见的，输入也变了。
    const hiddenPump = {
      key: "hidden-pump",
      name: "胸口的铁泵",
      look: "贴在肋骨上的一枚小铁泵，隔着衣服看不出来。",
      kind: "accessory" as const,
      participatesInAppearance: false,
      count: 1,
    };
    const world = {
      ...APPEARANCE_WORLD,
      actors: APPEARANCE_WORLD.actors.map((actor) =>
        actor.name === "缄默抄经人" ? { ...actor, items: [...actor.items, hiddenPump] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "换下可见饰品测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "缄默抄经人");
    const service = new AppearanceService("身上裹着半幅无字经页。");

    expect(
      (
        await submitPlayerAction(
          handle.db,
          created.game.slug,
          "缄默抄经人",
          {
            actions: [
              {
                kind: "equip",
                item: await actorItemSeq(handle.db, created.game.slug, "缄默抄经人", "胸口的铁泵"),
              },
            ],
          },
          { service, inferenceService: service },
        )
      ).ok,
    ).toBe(true);
    expect(service.calls).toBe(1);
    // 新穿的那件不进输入，旧的那件也不再在槽里。
    expect(service.observation).not.toContain("测试护符");
    expect(service.observation).not.toContain("胸口的铁泵");
  });

  it("死亡转移后穿戴引用仍指向掉落道具，搜走时清引用并重算尸体外观", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体穿戴引用测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const monk = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    await declareDeaths(handle.db, created.game.slug, { openTasks: false });

    const dead = await getGameState(handle.db, created.game.slug);
    const corpseBefore = dead.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!corpseBefore) {
      throw new Error("缺少提灯修士");
    }
    expect(corpseBefore.items).toEqual([]);
    expect(corpseBefore.droppedItems.map((item) => item.name)).toEqual(["铅封提灯"]);
    expect(
      buildAppearanceFormula(corpseBefore, { kind: "given", text: "仰面倒在石阶上。" }).worn,
    ).toEqual([expect.objectContaining({ name: "铅封提灯" })]);

    const service = new AppearanceService("仰面倒在石阶上，身上的提灯已被取走。");
    const looted = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "loot", target: "提灯修士" }] },
      { service, inferenceService: service },
    );
    expect(looted.ok).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.observation).toContain("当前穿戴");
    expect(service.observation).not.toContain("铅封提灯");

    const after = await getGameState(handle.db, created.game.slug);
    const corpse = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.equipment).toEqual({});
    expect(corpse?.droppedItems).toEqual([]);
    expect(corpse?.appearance.text).toBe("仰面倒在石阶上，身上的提灯已被取走。");

    // 复活对账作废条件行，并按活人公式重推一次外观。
    await handle.db.update(actors).set({ hp: 10 }).where(eq(actors.id, corpseBefore.id));
    await declareDeaths(handle.db, created.game.slug, {
      openTasks: false,
      inferenceService: service,
    });
    expect(service.calls).toBe(2);
    const revivedState = await getGameState(handle.db, created.game.slug);
    const revived = revivedState.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(revived?.conditions).toBeNull();
    expect(service.observation).not.toContain("仰面倒在石阶上");
  });

  it("recomputes when a worn item is given away", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "交出穿戴测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new AppearanceService("只穿旧衬衣，手背沾着新土。");
    const give = async (itemName: string) =>
      submitPlayerAction(
        handle.db,
        created.game.slug,
        "守烬人",
        {
          actions: [
            {
              kind: "give",
              target: "提灯修士",
              item: await actorItemSeq(handle.db, created.game.slug, "守烬人", itemName),
            },
          ],
        },
        { service, inferenceService: service },
      );

    // 交出的正是身上那件：穿戴索引变了，外观输入也跟着变。
    expect((await give("旧羊毛斗篷")).ok).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.observation).not.toContain("旧羊毛斗篷");

    // 交出没穿的东西：输入没变，不重算。
    expect((await give("测试钥匙")).ok).toBe(true);
    expect(service.calls).toBe(1);
  });

  it("reuses the locked snapshot: same key does not call the model again", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观缓存测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new AppearanceService("只穿旧衬衣，手背沾着新土。");

    const first = await rebuildAppearance(handle.db, created.game.slug, "守烬人", { service });
    expect(first.ok).toBe(true);
    expect(first.reused).toBe(false);
    expect(service.calls).toBe(1);

    // 输入没变：当前行的 key 就是这次的 key，不推理、不追加记录。
    const second = await rebuildAppearance(handle.db, created.game.slug, "守烬人", { service });
    expect(second.ok).toBe(true);
    expect(second.reused).toBe(true);
    expect(second.appearance).toBe(first.appearance);
    expect(service.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "守烬人");
    if (!actor) {
      throw new Error("缺少守烬人");
    }
    const rows = await handle.db
      .select()
      .from(appearances)
      .where(eq(appearances.signatureId, actor.signature.id));
    // seed 一条 + 重推一条：第二次命中没有写行。
    expect(rows).toHaveLength(2);
  });

  it("维护性重推写记录但不写外观事件：世界没有发生新事实", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观重推测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new AppearanceService("披着旧羊毛斗篷，手背沾着新土。");

    // 维护入口：真的重算了。
    const pushed = await advanceAppearance(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service },
    );
    expect(pushed.results[0]?.ok).toBe(true);
    expect(service.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    // seed 一条 + 重推一条。
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "守烬人");
    if (!actor) {
      throw new Error("缺少守烬人");
    }
    const rows = await handle.db
      .select()
      .from(appearances)
      .where(eq(appearances.signatureId, actor.signature.id));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    // 没有「外观变了」事件。
    expect(state.messages.some((message) => message.kind === "appearance")).toBe(false);
  });

  it("reuses a historical snapshot when the same inputs come back", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观回头测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new WornAwareAppearanceService();
    const wearTurn = (
      action: { kind: "equip"; item: number } | { kind: "unequip"; slot: "armor" },
    ) =>
      submitPlayerAction(
        handle.db,
        created.game.slug,
        "守烬人",
        { actions: [action] },
        { service, inferenceService: service },
      );
    const unequip = () => wearTurn({ kind: "unequip", slot: "armor" });
    const equip = async () =>
      wearTurn({
        kind: "equip",
        item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷"),
      });

    expect((await unequip()).ok).toBe(true);
    expect(service.calls).toBe(1);
    const stateAfterFirst = await getGameState(handle.db, created.game.slug);
    const withoutArmor = stateAfterFirst.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人")?.appearance.text;
    expect(withoutArmor).toBeTruthy();

    // 穿回去：穿戴回到开局那一组，但开局记录没有 key，所以这里仍是一次新渲染。
    expect((await equip()).ok).toBe(true);
    expect(service.calls).toBe(2);

    // 再脱一次：这组输入出现过，复用那一段文本，不再问模型。
    expect((await unequip()).ok).toBe(true);
    expect(service.calls).toBe(2);
    const stateAfterThird = await getGameState(handle.db, created.game.slug);
    const backToWithout = stateAfterThird.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(backToWithout?.appearance.text).toBe(withoutArmor);

    // 过程仍是三个世界事件：穿、脱、穿各广播一次，最后一条回到最初那段文本。
    const broadcasts = stateAfterThird.messages.filter((message) => message.kind === "appearance");
    expect(broadcasts).toHaveLength(3);
    expect(broadcasts[0]?.content).toContain(withoutArmor);
    expect(broadcasts.at(-1)?.content).toContain(withoutArmor);
  });

  it("broadcasts the new appearance with observer-relative references", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观广播测试局",
      world: APPEARANCE_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const bystander = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!keeper || !bystander) {
      throw new Error("缺少测试角色");
    }

    // 提灯修士没被介绍过守烬人：广播只能出现未命名展示与新外观，不能漏出真名。
    await handle.db
      .delete(actorSignatureNames)
      .where(
        and(
          eq(actorSignatureNames.gameId, created.game.id),
          eq(actorSignatureNames.observerActorId, bystander.id),
          eq(actorSignatureNames.signatureId, keeper.signature.id),
        ),
      );

    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new AppearanceService("斗篷下摆结着新泥，手背全是湿土。");
    await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", slot: "armor" }] },
      { service, inferenceService: service },
    );

    const memories = await getGameMemories(handle.db, created.game.id);
    const latest = memories.find((memory) => memory.name === "提灯修士")?.messages.at(-1);
    expect(latest?.content).toContain("斗篷下摆结着新泥，手背全是湿土。");
    expect(latest?.content).toMatch(/未命名者#\d+的可见外观变了/);
    expect(latest?.content).not.toContain("守烬人");

    // 外观变化也是自己的记忆事件：用「你」，不带名字。
    const selfLatest = memories.find((memory) => memory.name === "守烬人")?.messages.at(-1);
    expect(selfLatest?.content).toContain("你的可见外观变了");
    expect(selfLatest?.content).toContain("斗篷下摆结着新泥，手背全是湿土。");

    // 舞台记忆也记下外观变化的结果（上帝视角，带真名与新外观）。
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === keeper.id),
    );
    const stageText =
      memories
        .find((memory) => memory.ownerType === "stage" && memory.ownerId === stage?.id)
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(stageText).toContain("守烬人的可见外观变了");
    expect(stageText).toContain("斗篷下摆结着新泥，手背全是湿土。");

    // 公共事件流也有一条：上帝视角、带真名、带新外观全文——客户端据此做后续处理。
    const after = await getGameState(handle.db, created.game.slug);
    const appearances = after.messages.filter((message) => message.kind === "appearance");
    expect(appearances).toHaveLength(1);
    expect(appearances[0]?.content).toContain("守烬人的可见外观变了");
    expect(appearances[0]?.content).toContain("斗篷下摆结着新泥，手背全是湿土。");
    expect(appearances[0]?.sourceActorId).toBe(keeper.id);
  });

  it("隐匿中不写外观行：不广播的那次，世界面上没有「外观变了」这条事实", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "隐匿换装测试局",
      world: APPEARANCE_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!keeper) {
      throw new Error("缺少守烬人");
    }
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    // 先让他藏起来，再换装：外观记录照写，但不广播，也就不进公共事件流。
    await setActorConcealed(handle.db, keeper.id, true, new Date());
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      slot: ["armor"],
    });

    const after = await getGameState(handle.db, created.game.slug);
    // 穿脱本身照常记：谁在哪个槽上做了什么，与世界看不看得见无关。
    expect(after.messages.some((message) => message.kind === "unequip")).toBe(true);
    expect(after.messages.some((message) => message.kind === "appearance")).toBe(false);
  });

  it("隐匿中外观变化不广播，但舞台记忆照记结果", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "隐匿外观舞台记忆测试局",
      world: APPEARANCE_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === keeper?.id),
    );
    if (!keeper || !stage) {
      throw new Error("缺少测试角色");
    }
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await setActorConcealed(handle.db, keeper.id, true, new Date());
    const service = new AppearanceService("粗布裹得更紧，看不见脸。");
    const result = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", slot: "armor" }] },
      { service, inferenceService: service },
    );
    expect(result.ok).toBe(true);
    // 隐匿只跳过广播，舞台记忆照写，所以仍要求舞台回合。
    expect(result.needsStage).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    expect(after.messages.some((message) => message.kind === "appearance")).toBe(false);
    const memories = await getGameMemories(handle.db, created.game.id);
    const bystanderText =
      memories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(bystanderText).not.toContain("脱下了护甲");
    expect(bystanderText).not.toContain("粗布裹得更紧");
    // 外观落账层自己拦下：自己那份观察也不写，不是靠观察层守卫。
    const keeperText =
      memories
        .find((memory) => memory.name === "守烬人")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(keeperText).not.toContain("你的可见外观变了");
    expect(keeperText).not.toContain("粗布裹得更紧");
    // 舞台记忆按惯例照写：换装行为与外观结果都在。
    const stageText =
      memories
        .find((memory) => memory.ownerType === "stage" && memory.ownerId === stage.id)
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(stageText).toContain("守烬人脱下了护甲。");
    expect(stageText).toContain("守烬人的可见外观变了");
    expect(stageText).toContain("粗布裹得更紧，看不见脸。");
  });
});

/** 记录输入的假渲染器：不碰模型，直接交回固定文本。 */
function fixedRenderer(id: string, text: string) {
  const calls: AppearanceRenderInput[] = [];
  const renderer: AppearanceRenderer = {
    id,
    async render(input) {
      calls.push(input);
      return { text };
    },
  };
  return { renderer, calls };
}

describe.skipIf(!testDatabaseUrl)("appearance renderer plugin", () => {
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

  it("feeds the structured input to an injected renderer and audits its id", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "渲染器注入测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const { renderer, calls } = fixedRenderer("test:fixed", "只穿旧衬衣，手背沾着新土。");

    const first = await updateAppearance(handle.db, created.game.slug, "守烬人", { renderer });
    expect(first.ok).toBe(true);
    expect(first.reused).toBe(false);
    expect(calls).toHaveLength(1);

    const input = calls[0];
    if (!input) {
      throw new Error("渲染器没有收到输入");
    }
    expect(input.form.length).toBeGreaterThan(0);
    expect(input.stylePack).toContain("外观渲染");
    expect(input.visibleState).toEqual({ kind: "statusEffects" });
    expect(input.task).toContain("## 当前穿戴");

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "守烬人");
    if (!actor) {
      throw new Error("缺少守烬人");
    }
    // 输入里的穿戴与引擎公式完全一致：插件拿到的就是引擎要渲染的那份数据。
    expect(input.worn.map((item) => item.name)).toEqual(
      buildAppearanceFormula(actor, { kind: "statusEffects" }).worn.map((item) => item.name),
    );
    const rows = await handle.db
      .select()
      .from(appearances)
      .where(eq(appearances.signatureId, actor.signature.id));
    const runtime = rows.filter((row) => row.input.source === "runtime");
    expect(runtime).toHaveLength(1);
    expect(runtime[0]?.input.source === "runtime" && runtime[0].input.renderer).toBe("test:fixed");
    expect(runtime[0]?.input.source === "runtime" && runtime[0].input.visibleState).toEqual({
      kind: "statusEffects",
    });
    expect(runtime[0]?.key).toBe(
      appearanceKey({
        rendererId: "test:fixed",
        styleHash: runtime[0]?.input.source === "runtime" ? runtime[0].input.styleHash : "",
        inputMessage: runtime[0]?.input.source === "runtime" ? runtime[0].input.inputMessage : "",
      }),
    );

    // 同一份输入 + 同一个渲染器：直接命中当前行，不再调用渲染器。
    const second = await updateAppearance(handle.db, created.game.slug, "守烬人", { renderer });
    expect(second.reused).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("re-renders when the renderer changes even if the input is identical", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "渲染器替换测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const a = fixedRenderer("test:a", "甲版的旧衬衣。");
    const b = fixedRenderer("test:b", "乙版的旧衬衣。");

    expect(
      (await updateAppearance(handle.db, created.game.slug, "守烬人", { renderer: a.renderer })).ok,
    ).toBe(true);
    const second = await updateAppearance(handle.db, created.game.slug, "守烬人", {
      renderer: b.renderer,
    });

    expect(second.ok).toBe(true);
    expect(second.reused).toBe(false);
    expect(b.calls).toHaveLength(1);
    expect(second.appearance).toBe("乙版的旧衬衣。");
  });

  it("guards text from a renderer that bypasses the submit tool", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "渲染器守卫测试局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const leaked = fixedRenderer("test:leak", "守烬人站在门口。");

    const result = await updateAppearance(handle.db, created.game.slug, "守烬人", {
      renderer: leaked.renderer,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("不能包含角色名");
  });
});

describe.skipIf(!testDatabaseUrl)("appearance 里的状态效果", () => {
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

  /** 这一局的守烬人；多数断言只看他的外观、效果与 hp。 */
  const keeperOf = async (slug: string) => {
    const state = await getGameState(handle.db, slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!keeper) {
      throw new Error("缺少守烬人");
    }
    return keeper;
  };

  /** 建一局并把守烬人的效果设成给的那组。 */
  const withStatusEffects = async (name: string, statusEffects: readonly StatusEffectInput[]) => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: APPEARANCE_WORLD,
    });
    const keeper = await keeperOf(created.game.slug);
    await setActorStatusEffects(
      handle.db,
      keeper.id,
      statusEffects.map(toStatusEffect),
      new Date(),
    );
    return created;
  };

  const wet = (duration: number) => ({
    key: "drenched",
    name: "淋湿",
    content: "雨还没干。",
    appearance: "靴口一圈深色。",
    duration,
  });

  it("可见效果进公式，时长变化不改变 key", async () => {
    const created = await withStatusEffects("效果进公式测试局", [wet(3)]);
    const { renderer, calls } = fixedRenderer("test:effects", "披着旧衬衣，靴口一圈深色。");

    const first = await rebuildAppearance(handle.db, created.game.slug, "守烬人", { renderer });
    expect(first.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.task).toContain("## 当前状态");
    expect(calls[0]?.task).toContain("- 淋湿：靴口一圈深色。");
    expect(calls[0]?.task).toContain("以状态为准");
    expect(calls[0]?.statusEffects).toEqual([
      { key: "drenched", name: "淋湿", appearance: "靴口一圈深色。" },
    ]);

    // 时长不进公式：减一之后是同一张快照，不烧一次推理。
    const keeper = await keeperOf(created.game.slug);
    await setActorStatusEffects(handle.db, keeper.id, [toStatusEffect(wet(2))], new Date());
    const second = await rebuildAppearance(handle.db, created.game.slug, "守烬人", { renderer });
    expect(second.reused).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("效果顺序不改变 key，没写可见文本的效果不参与", async () => {
    const first = { key: "a", name: "甲", content: "甲。", appearance: "左手缠着布。" };
    const second = { key: "b", name: "乙", content: "乙。", appearance: "袖口是湿的。" };
    const created = await withStatusEffects("效果顺序测试局", [first, second]);
    const { renderer, calls } = fixedRenderer("test:order", "左手缠着布，袖口是湿的。");

    expect((await rebuildAppearance(handle.db, created.game.slug, "守烬人", { renderer })).ok).toBe(
      true,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.statusEffects?.map((statusEffect) => statusEffect.key)).toEqual(["a", "b"]);

    const keeper = await keeperOf(created.game.slug);
    // 换顺序再加重一条看不见的效果：任务文本不变，key 也不该变。
    const hidden = { key: "c", name: "丙", content: "只有自己知道。" };
    await setActorStatusEffects(
      handle.db,
      keeper.id,
      [second, hidden, first].map(toStatusEffect),
      new Date(),
    );
    const again = await rebuildAppearance(handle.db, created.game.slug, "守烬人", { renderer });
    expect(again.reused).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("空回合里效果到期：重算一次并广播，第二次空回合不再重算", async () => {
    const created = await withStatusEffects("效果到期测试局", [wet(1)]);
    const service = new EffectAwareAppearanceService();

    // 先在效果还在时算一次：任务文本里该有这一句。
    await rebuildAppearance(handle.db, created.game.slug, "守烬人", { service });
    expect(service.calls).toBe(1);
    expect(service.observation).toContain("淋湿");

    // 空回合把最后一格走完，效果到期：集合变了，重算一次并广播。
    const firstOrder = await createRoundOp(handle.db, created.game.slug);
    const firstEmpty = await emptyTurn(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { inferenceService: service },
    );
    expect(firstEmpty.results[0]).toMatchObject({
      needsStage: true,
      stage: { name: "灰烬门廊" },
    });
    expect(service.calls).toBe(2);
    expect(service.observation).not.toContain("淋湿");

    const keeper = await keeperOf(created.game.slug);
    expect(keeper.statusEffects).toEqual([]);
    expect(keeper.appearance.text).toBe("披着旧衬衣，靴口是干的。");
    const messages = await listGameMessages(handle.db, created.game.id);
    expect(messages.filter((message) => message.kind === "appearance")).toHaveLength(1);

    // 集合没再变：新开一轮再记一次空回合，不重算、也不再广播。
    await completeRoundOp(handle.db, created.game.slug, firstOrder.round.id);
    await createRoundOp(handle.db, created.game.slug);
    const secondEmpty = await emptyTurn(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { inferenceService: service },
    );
    expect(secondEmpty.results[0]?.needsStage).toBe(false);
    expect(service.calls).toBe(2);
    const after = await listGameMessages(handle.db, created.game.id);
    expect(after.filter((message) => message.kind === "appearance")).toHaveLength(1);
  });

  it("无推理动作的回合里效果到期：也要重算外观", async () => {
    const created = await withStatusEffects("说话回合到期测试局", [wet(1)]);
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const service = new EffectAwareAppearanceService();

    // announce 不需要计划推理、也不要求舞台回合；回合末的到期重算不能因此被跳过。
    const result = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "announce", message: "火还在烧。" }] },
      { service, inferenceService: service, judge: allowAllDialogue },
    );
    expect(result.ok).toBe(true);
    // announce 本身不要求舞台回合；外观到期重算的通知让它需要一次。
    expect(result.needsStage).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.observation).not.toContain("淋湿");

    const keeper = await keeperOf(created.game.slug);
    expect(keeper.statusEffects).toEqual([]);
    expect(keeper.appearance.text).toBe("披着旧衬衣，靴口是干的。");
    const messages = await listGameMessages(handle.db, created.game.id);
    expect(messages.filter((message) => message.kind === "appearance")).toHaveLength(1);
  });

  it("外观未变或渲染失败时不通知舞台，也不要求舞台回合", async () => {
    // 文本逐字相同：写记录但不通知。
    const unchangedGame = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观未变不触发舞台局",
      world: APPEARANCE_WORLD,
    });
    const before = await getGameState(handle.db, unchangedGame.game.slug);
    const keeper = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!keeper) {
      throw new Error("缺少守烬人");
    }
    await takeActorControl(handle.db, unchangedGame.game.slug, "守烬人");
    const same = new AppearanceService(keeper.appearance.text);
    const unchanged = await submitPlayerAction(
      handle.db,
      unchangedGame.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", slot: "armor" }] },
      { service: same, inferenceService: same },
    );
    expect(unchanged.ok).toBe(true);
    expect(same.calls).toBe(1);
    expect(unchanged.needsStage).toBe(false);

    // 渲染失败：留下缺口，不通知舞台。
    const failedGame = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观失败不触发舞台局",
      world: APPEARANCE_WORLD,
    });
    await takeActorControl(handle.db, failedGame.game.slug, "守烬人");
    const failed = await submitPlayerAction(
      handle.db,
      failedGame.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", slot: "armor" }] },
      { service: silentService, inferenceService: silentService },
    );
    expect(failed.ok).toBe(true);
    expect(failed.appearanceError).toBeTruthy();
    expect(failed.needsStage).toBe(false);
  });
});
