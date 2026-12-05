import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import { DEMO_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorSignatureNames, appearances } from "../src/db/schema";
import {
  type AppearanceRenderer,
  type AppearanceRenderInput,
  appearanceKey,
  buildAppearanceFormula,
  createGame,
  getGameMemories,
  getGameState,
  parseAppearance,
  playerEquip,
  playerGive,
  playerUnequip,
  playerWait,
  rebuildAppearance,
  takeActorControl,
  updateAppearance,
} from "../src/game";
import { setActorConcealed } from "../src/game/persistence/actors";
import { advanceAppearance } from "../src/game-ops";
import { ChatCompletionResult, type ChatCompletionService, type ToolCall } from "../src/llm";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe("appearance input", () => {
  it("rejects handles and known actor names", () => {
    expect(() => parseAppearance({ appearance: "裹尸布上沾着石灰。" })).not.toThrow();
    expect(() => parseAppearance({ appearance: "#12 站在门口。" })).toThrow("编号引用");
    // 舞台与道具的名字是公共标签，写进外观的描述本身不算泄漏。
    expect(() => parseAppearance({ appearance: "煤渣倒在门口。" })).not.toThrow();
    expect(() => parseAppearance({ appearance: "煤渣倒在门口。" }, ["煤渣"])).toThrow(
      "不能包含角色名",
    );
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
    const text = request.inputMessage.includes("补丁斗篷")
      ? "披着补丁斗篷，手背沾着新土。"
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

describe.skipIf(!testDatabaseUrl)("appearance fusion", () => {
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

  /** 玩家的换装是编辑：落账之后要「交出去」（空过）才会重算外观。 */
  const submitWear = (slug: string, actor: string, service: ChatCompletionService) =>
    playerWait(handle.db, slug, actor, { inferenceService: service });

  it("recomputes appearance from form, worn equipment and memory after changing equipment", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "外观融合测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(keeper?.appearance.text).toContain("斗篷");

    await takeActorControl(handle.db, created.game.slug, "奥德里克");

    const service = new AppearanceService("只穿旧衬衣，手背沾着新土。");
    // 先撞一次拒绝：已经穿着的那件再穿一次不落账、不烧回合，也不该碰外观。
    await expect(
      playerEquip(
        handle.db,
        created.game.slug,
        "奥德里克",
        { itemNames: ["补丁斗篷"] },
        { inferenceService: service },
      ),
    ).rejects.toThrow("已经穿着这件道具");
    // 换装走真实入口：编辑落账（不推外观），交出去（空过）时才补一次外观推理。
    const result = await playerUnequip(
      handle.db,
      created.game.slug,
      "奥德里克",
      { slots: ["armor"] },
      { inferenceService: service },
    );

    expect(result.ok).toBe(true);
    expect(result.endedTurn).toBe(false);
    expect(service.calls).toBe(0);
    expect((await submitWear(created.game.slug, "奥德里克", service)).ok).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.observation).toContain("人类:");
    // 战役设定在 actor 的宪法里，任务输入不重复下发。
    expect(service.systemPrompt).toContain("这是一个架空的黑暗奇幻世界");
    expect(service.observation).not.toContain("这是一个架空的黑暗奇幻世界");
    expect(service.observation).not.toContain("补丁斗篷");

    const state = await getGameState(handle.db, created.game.slug);
    const updated = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(updated?.appearance.text).toBe("只穿旧衬衣，手背沾着新土。");
    expect(updated?.equipment.armor).toBeUndefined();
    if (!updated) {
      throw new Error("缺少奥德里克");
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
    // 快照是锁定公式的四个分量：被卸下的穿戴不在其中，条件 key 与当前条件一致。
    expect(input.worn).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ name: "补丁斗篷" })]),
    );
    expect(input.inputMessage).toContain("## 当前穿戴");
    expect(input.inputMessage).not.toContain("补丁斗篷");
    expect(input.conditionsKey).toBe(updated.conditions.key);
    expect(input.reused).toBe(false);
    expect(input.key).toBe(equipmentRow?.key);
    expect(input.model).toBeNull();

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "奥德里克");
    const systemPrompt = keeperMemory?.messages.find((message) => message.type === "system");
    expect(systemPrompt?.content).toContain("人类:");
    expect(systemPrompt?.content).not.toContain("只穿旧衬衣");
  });

  it("keeps one armor slot and one accessory slot", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "槽位收敛测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    const service = new AppearanceService("裹着发黄的布，颈上的断链垂在锁骨前。");
    const wear = (itemNames: string[]) =>
      playerEquip(
        handle.db,
        created.game.slug,
        "无名者",
        { itemNames },
        { inferenceService: service },
      );

    // 已经穿着的那件再穿一次：拒绝，不白烧一个回合。
    await expect(wear(["颈上的断链"])).rejects.toThrow("已经穿着这件道具");

    // 断链声明了参与外观：先脱、再按名字穿回去，交出去时补一次外观推理。
    await playerUnequip(handle.db, created.game.slug, "无名者", { itemNames: ["颈上的断链"] });
    expect((await wear(["颈上的断链"])).ok).toBe(true);
    expect(service.calls).toBe(0);
    await submitWear(created.game.slug, "无名者", service);
    expect(service.calls).toBe(1);
    expect(service.observation).toContain("饰品：颈上的断链");

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "无名者");
    expect(actor?.equipment).toEqual({
      armor: "发黄的裹尸布",
      accessory: "颈上的断链",
    });
  });

  it("keeps an accessory out of appearance when the content says so", async () => {
    // 同一个槽位、同一套引擎：这件饰品声明不参与外观，所以穿戴它不重算、不广播。
    const hiddenPump = {
      key: "hidden-pump",
      name: "胸口的铁泵",
      description: "贴在肋骨上的一枚小铁泵，隔着衣服看不出来。",
      kind: "accessory" as const,
      appearsInAppearance: false,
      count: 1,
    };
    const world = {
      ...BELL_MONASTERY_WORLD,
      actors: BELL_MONASTERY_WORLD.actors.map((actor) =>
        actor.name === "奥德里克"
          ? { ...actor, inventory: [...actor.inventory, hiddenPump] }
          : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "隐藏饰品测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const service = new AppearanceService("不应被调用。");

    expect(
      (
        await playerEquip(
          handle.db,
          created.game.slug,
          "奥德里克",
          { itemNames: ["胸口的铁泵"] },
          { inferenceService: service },
        )
      ).ok,
    ).toBe(true);
    expect(service.calls).toBe(0);
    expect(service.observation).toBe("");

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    if (!actor) {
      throw new Error("缺少奥德里克");
    }
    // 穿戴索引照常维护：它只是不进外观。
    expect(actor.equipment.accessory).toBe("胸口的铁泵");
    expect(
      buildAppearanceFormula(actor, actor.conditions).worn.map(({ name }) => name),
    ).not.toContain("胸口的铁泵");

    // 卸下也一样：从头到尾没有外观推理。
    expect(
      (
        await playerUnequip(
          handle.db,
          created.game.slug,
          "奥德里克",
          { slots: ["accessory"] },
          { inferenceService: service },
        )
      ).ok,
    ).toBe(true);
    expect(service.calls).toBe(0);
  });

  it("recomputes when a visible accessory is replaced by a hidden one", async () => {
    // 换下来那件参与外观：即使新穿的是看不见的，输入也变了。
    const hiddenPump = {
      key: "hidden-pump",
      name: "胸口的铁泵",
      description: "贴在肋骨上的一枚小铁泵，隔着衣服看不出来。",
      kind: "accessory" as const,
      appearsInAppearance: false,
      count: 1,
    };
    const world = {
      ...BELL_MONASTERY_WORLD,
      actors: BELL_MONASTERY_WORLD.actors.map((actor) =>
        actor.name === "无名者" ? { ...actor, inventory: [...actor.inventory, hiddenPump] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "换下可见饰品测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    const service = new AppearanceService("身上裹着半幅发黄的裹尸布。");

    expect(
      (
        await playerEquip(
          handle.db,
          created.game.slug,
          "无名者",
          { itemNames: ["胸口的铁泵"] },
          { inferenceService: service },
        )
      ).ok,
    ).toBe(true);
    await submitWear(created.game.slug, "无名者", service);
    expect(service.calls).toBe(1);
    // 新穿的那件不进输入，旧的那件也不再在槽里。
    expect(service.observation).not.toContain("颈上的断链");
    expect(service.observation).not.toContain("胸口的铁泵");
  });

  it("recomputes when a worn item is given away", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "交出穿戴测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const service = new AppearanceService("只穿旧衬衣，手背沾着新土。");
    const give = (itemName: string) =>
      playerGive(
        handle.db,
        created.game.slug,
        "奥德里克",
        { targetActorRef: "小狗“煤渣”", itemName },
        { inferenceService: service },
      );

    // 交出的正是身上那件：穿戴索引变了，外观输入也跟着变。
    expect((await give("补丁斗篷")).ok).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.observation).not.toContain("补丁斗篷");

    // 交出没穿的东西：输入没变，不重算。
    expect((await give("闸门钥匙")).ok).toBe(true);
    expect(service.calls).toBe(1);
  });

  it("reuses the locked snapshot: same key does not call the model again", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "外观缓存测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const service = new AppearanceService("只穿旧衬衣，手背沾着新土。");

    const first = await rebuildAppearance(handle.db, created.game.slug, "奥德里克", { service });
    expect(first.ok).toBe(true);
    expect(first.reused).toBe(false);
    expect(service.calls).toBe(1);

    // 输入没变：当前行的 key 就是这次的 key，不推理、不追加记录。
    const second = await rebuildAppearance(handle.db, created.game.slug, "奥德里克", { service });
    expect(second.ok).toBe(true);
    expect(second.reused).toBe(true);
    expect(second.appearance).toBe(first.appearance);
    expect(service.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    if (!actor) {
      throw new Error("缺少奥德里克");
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
      username: DEMO_USER.username,
      name: "外观重推测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const service = new AppearanceService("披着补丁斗篷，手背沾着新土。");

    // 维护入口：真的重算了。
    const pushed = await advanceAppearance(
      handle.db,
      created.game.slug,
      { actors: ["奥德里克"] },
      { service },
    );
    expect(pushed.results[0]?.ok).toBe(true);
    expect(service.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    // seed 一条 + 重推一条。
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    if (!actor) {
      throw new Error("缺少奥德里克");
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
      username: DEMO_USER.username,
      name: "外观回头测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const service = new WornAwareAppearanceService();
    const unequip = () =>
      playerUnequip(
        handle.db,
        created.game.slug,
        "奥德里克",
        { slots: ["armor"] },
        { inferenceService: service },
      );
    const equip = () =>
      playerEquip(
        handle.db,
        created.game.slug,
        "奥德里克",
        { itemNames: ["补丁斗篷"] },
        { inferenceService: service },
      );

    expect((await unequip()).ok).toBe(true);
    await submitWear(created.game.slug, "奥德里克", service);
    expect(service.calls).toBe(1);
    const stateAfterFirst = await getGameState(handle.db, created.game.slug);
    const withoutArmor = stateAfterFirst.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克")?.appearance.text;
    expect(withoutArmor).toBeTruthy();

    // 穿回去：穿戴回到开局那一组，但开局记录没有 key，所以这里仍是一次新渲染。
    expect((await equip()).ok).toBe(true);
    await submitWear(created.game.slug, "奥德里克", service);
    expect(service.calls).toBe(2);

    // 再脱一次：这组输入出现过，复用那一段文本，不再问模型。
    expect((await unequip()).ok).toBe(true);
    await submitWear(created.game.slug, "奥德里克", service);
    expect(service.calls).toBe(2);
    const stateAfterThird = await getGameState(handle.db, created.game.slug);
    const backToWithout = stateAfterThird.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(backToWithout?.appearance.text).toBe(withoutArmor);

    // 过程仍是三个世界事件：穿、脱、穿各广播一次，最后一条回到最初那段文本。
    const broadcasts = stateAfterThird.messages.filter((message) => message.kind === "appearance");
    expect(broadcasts).toHaveLength(3);
    expect(broadcasts[0]?.content).toContain(withoutArmor);
    expect(broadcasts.at(-1)?.content).toContain(withoutArmor);
  });

  it("broadcasts the new appearance with observer-relative references", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "外观广播测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const odric = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    const cinder = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "小狗“煤渣”");
    if (!odric || !cinder) {
      throw new Error("缺少测试角色");
    }

    // 煤渣没被介绍过奥德里克：广播只能出现编号与新外观，不能漏出真名。
    await handle.db
      .delete(actorSignatureNames)
      .where(
        and(
          eq(actorSignatureNames.gameId, created.game.id),
          eq(actorSignatureNames.observerActorId, cinder.id),
          eq(actorSignatureNames.signatureId, odric.signature.id),
        ),
      );

    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const service = new AppearanceService("斗篷下摆结着新泥，手背全是湿土。");
    await playerUnequip(
      handle.db,
      created.game.slug,
      "奥德里克",
      { slots: ["armor"] },
      { inferenceService: service },
    );
    await submitWear(created.game.slug, "奥德里克", service);

    const memories = await getGameMemories(handle.db, created.game.id);
    const latest = memories.find((memory) => memory.name === "小狗“煤渣”")?.messages.at(-1);
    expect(latest?.content).toContain("斗篷下摆结着新泥，手背全是湿土。");
    expect(latest?.content).toContain(`#${odric.signature.seq}的可见外观变了`);
    expect(latest?.content).not.toContain("奥德里克");

    // 外观变化也是自己的记忆事件：用「你」，不带名字。
    const selfLatest = memories.find((memory) => memory.name === "奥德里克")?.messages.at(-1);
    expect(selfLatest?.content).toContain("你的可见外观变了");
    expect(selfLatest?.content).toContain("斗篷下摆结着新泥，手背全是湿土。");

    // 公共事件流也有一条：上帝视角、带真名、带新外观全文——客户端据此做后续处理。
    const after = await getGameState(handle.db, created.game.slug);
    const appearances = after.messages.filter((message) => message.kind === "appearance");
    expect(appearances).toHaveLength(1);
    expect(appearances[0]?.content).toContain("奥德里克的可见外观变了");
    expect(appearances[0]?.content).toContain("斗篷下摆结着新泥，手背全是湿土。");
    expect(appearances[0]?.sourceActorId).toBe(odric.id);
  });

  it("隐匿中不写外观行：不广播的那次，世界面上没有「外观变了」这条事实", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "隐匿换装测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const odric = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    if (!odric) {
      throw new Error("缺少奥德里克");
    }
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    // 先让他藏起来，再换装：外观记录照写，但不广播，也就不进公共事件流。
    await setActorConcealed(handle.db, odric.id, true, new Date());
    await playerUnequip(
      handle.db,
      created.game.slug,
      "奥德里克",
      { slots: ["armor"] },
      { inferenceService: new AppearanceService("斗篷不见了，只剩一身旧衬衣。") },
    );

    const after = await getGameState(handle.db, created.game.slug);
    // 穿脱本身照常记：谁在哪个槽上做了什么，与世界看不看得见无关。
    expect(after.messages.some((message) => message.kind === "unequip")).toBe(true);
    expect(after.messages.some((message) => message.kind === "appearance")).toBe(false);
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
    await seedDemoData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("feeds the structured input to an injected renderer and audits its id", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "渲染器注入测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const { renderer, calls } = fixedRenderer("test:fixed", "只穿旧衬衣，手背沾着新土。");

    const first = await updateAppearance(handle.db, created.game.slug, "奥德里克", { renderer });
    expect(first.ok).toBe(true);
    expect(first.reused).toBe(false);
    expect(calls).toHaveLength(1);

    const input = calls[0];
    if (!input) {
      throw new Error("渲染器没有收到输入");
    }
    expect(input.form.length).toBeGreaterThan(0);
    expect(input.stylePack).toContain("外观渲染");
    expect(input.conditions.life).toBe("alive");
    expect(input.task).toContain("## 当前穿戴");

    const state = await getGameState(handle.db, created.game.slug);
    const actor = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    if (!actor) {
      throw new Error("缺少奥德里克");
    }
    // 输入里的穿戴与引擎公式完全一致：插件拿到的就是引擎要渲染的那份数据。
    expect(input.worn.map((item) => item.name)).toEqual(
      buildAppearanceFormula(actor, actor.conditions).worn.map((item) => item.name),
    );
    const rows = await handle.db
      .select()
      .from(appearances)
      .where(eq(appearances.signatureId, actor.signature.id));
    const runtime = rows.filter((row) => row.input.source === "runtime");
    expect(runtime).toHaveLength(1);
    expect(runtime[0]?.input.source === "runtime" && runtime[0].input.renderer).toBe("test:fixed");
    expect(runtime[0]?.input.source === "runtime" && runtime[0].input.conditions).toEqual({
      posture: null,
      surface: null,
      structure: null,
    });
    expect(runtime[0]?.key).toBe(
      appearanceKey({
        rendererId: "test:fixed",
        styleHash: runtime[0]?.input.source === "runtime" ? runtime[0].input.styleHash : "",
        inputMessage: runtime[0]?.input.source === "runtime" ? runtime[0].input.inputMessage : "",
      }),
    );

    // 同一份输入 + 同一个渲染器：直接命中当前行，不再调用渲染器。
    const second = await updateAppearance(handle.db, created.game.slug, "奥德里克", { renderer });
    expect(second.reused).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("re-renders when the renderer changes even if the input is identical", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "渲染器替换测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const a = fixedRenderer("test:a", "甲版的旧衬衣。");
    const b = fixedRenderer("test:b", "乙版的旧衬衣。");

    expect(
      (await updateAppearance(handle.db, created.game.slug, "奥德里克", { renderer: a.renderer }))
        .ok,
    ).toBe(true);
    const second = await updateAppearance(handle.db, created.game.slug, "奥德里克", {
      renderer: b.renderer,
    });

    expect(second.ok).toBe(true);
    expect(second.reused).toBe(false);
    expect(b.calls).toHaveLength(1);
    expect(second.appearance).toBe("乙版的旧衬衣。");
  });

  it("guards text from a renderer that bypasses the submit tool", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "渲染器守卫测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const leaked = fixedRenderer("test:leak", "奥德里克站在门口。");

    const result = await updateAppearance(handle.db, created.game.slug, "奥德里克", {
      renderer: leaked.renderer,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("不能包含角色名");
  });
});
