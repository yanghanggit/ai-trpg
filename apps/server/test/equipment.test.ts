import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import { DEMO_USER } from "../src/identity";
import { memoryBody } from "./memory-content";
import { TEST_WORLD } from "./test-world";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  createGame,
  getActorView,
  getGameMemories,
  getGameState,
  playerEquip,
  playerMove,
  playerUnequip,
  playerWear,
  runActorTurn,
  settleActorPlan,
  takeActorControl,
} from "../src/game";

import { describeSelf, describeStageForActor } from "../src/game/agents/actor-turn";
import { playerActionBodySchema, submitPlayerAction } from "../src/game-ops";
import { ChatCompletionResult, type ChatCompletionService, type ToolCall } from "../src/llm";
import { buildActorTurnInput } from "./actor-turn-input";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("equip and unequip actions", () => {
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

  const createKeeperGame = async (name: string) => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name,
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    return created;
  };

  it("换装只改穿戴索引，不自动重写外观快照", async () => {
    const created = await createKeeperGame("换装不推外观测试局");
    const before = await getGameState(handle.db, created.game.slug);
    const keeperBefore = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    const appearanceBefore = keeperBefore?.appearance.text;

    // 先把斗篷卸下，再穿回去，两次都是纯动作。
    const removed = await playerUnequip(handle.db, created.game.slug, "奥德里克", {
      slots: ["armor"],
    });
    expect(removed.ok).toBe(true);
    expect(removed.plan?.actions[0]).toEqual({ kind: "unequip", slots: ["armor"] });

    const worn = await playerEquip(handle.db, created.game.slug, "奥德里克", {
      itemNames: ["补丁斗篷"],
    });
    expect(worn.ok).toBe(true);
    expect(worn.plan?.actions[0]).toEqual({ kind: "equip", itemNames: ["补丁斗篷"] });

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(keeper?.equipment.armor).toBe("补丁斗篷");
    // 没提供 inferenceService：动作不会顺手改外观，需要 agent:game appearance 单独推动。
    expect(keeper?.appearance.text).toBe(appearanceBefore);
    // 穿脱各落一条公共事件：公共事件流是上帝视角，穿什么、穿在哪个槽是一条世界事实。
    // 旁人「知不知道」不靠这一行——那是各自的外观观察（见外观用例）。
    expect(state.messages.map((message) => message.kind)).toEqual(["unequip", "equip"]);
    expect(state.messages[0]?.content).toBe(
      `奥德里克卸下了${keeperBefore?.equipment.armor}（护甲）。`,
    );
    expect(state.messages[1]?.content).toBe("奥德里克穿上了补丁斗篷（护甲）。");

    // 写进 actor 记忆的反馈已经脱敏：道具名就是名字本身。
    const memories = await getGameMemories(handle.db, created.game.id);
    const feedback =
      memories
        .find((memory) => memory.name === "奥德里克")
        ?.messages.filter((message) => memoryBody(message.content).startsWith("# 行动结果"))
        .map((message) => message.content.split("\n\n# 当时")[0] ?? message.content)
        .join("\n") ?? "";
    expect(feedback).toContain("你穿上了补丁斗篷");
    expect(feedback).toContain("你卸下了补丁斗篷");
  });

  it("可以只给道具名脱下；道具仍在背包里，只是不再计入穿戴", async () => {
    const created = await createKeeperGame("卸下后仍在背包测试局");
    // 按道具名寻址：槽位由它此刻占着的那一格反查，不必让调用方知道槽位。
    const removed = await playerUnequip(handle.db, created.game.slug, "奥德里克", {
      itemNames: ["掘墓人的铁锹"],
    });
    expect(removed.ok).toBe(true);
    expect(removed.plan?.actions[0]).toEqual({ kind: "unequip", itemNames: ["掘墓人的铁锹"] });

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(keeper?.equipment.weapon).toBeUndefined();
    expect(keeper?.items.map((item) => item.name)).toContain("掘墓人的铁锹");
    expect(state.messages[0]?.content).toBe("奥德里克卸下了掘墓人的铁锹（武器）。");
  });

  /**
   * 走路由那一层：请求形状 → 动作分派 → 服务层。
   *
   * 服务层的用例直接调 `playerEquip` / `playerUnequip`，绕过了分派；这里专门盯住
   * 「请求里的字段有没有被原样带下去」——漏一个字段，服务层只会看到「什么都没给」。
   */
  it("HTTP/CLI 的请求形状原样带到服务层：槽位可省，脱下可按名字", async () => {
    const created = await createKeeperGame("换装请求形状测试局");
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    // 换装不跑规划 loop；外观那一步给一个假服务，好让这一趟离线跑完。
    const services = {
      service: new AppearanceSubmitService("空着手，铁锹靠在肩上。"),
      inferenceService: new AppearanceSubmitService("空着手，铁锹靠在肩上。"),
    };
    // 先把武器脱掉，留出能按名字重穿的一件。
    await submitPlayerAction(
      handle.db,
      created.game.slug,
      "奥德里克",
      { kind: "unequip", item: "掘墓人的铁锹" },
      services,
    );
    const afterUnequip = await getGameState(handle.db, created.game.slug);
    const bare = afterUnequip.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(bare?.equipment.weapon).toBeUndefined();
    expect(afterUnequip.messages.map((message) => message.content)).toContain(
      "奥德里克卸下了掘墓人的铁锹（武器）。",
    );

    // 穿回去：不给槽位（本来也没有这个字段），由大类推出。
    await submitPlayerAction(
      handle.db,
      created.game.slug,
      "奥德里克",
      { kind: "equip", item: "掘墓人的铁锹" },
      services,
    );
    const afterEquip = await getGameState(handle.db, created.game.slug);
    const armed = afterEquip.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === keeper?.id);
    expect(armed?.equipment.weapon).toBe("掘墓人的铁锹");
  });

  /**
   * 请求体两种写法都收：一个名字（老调用方，web 至今这么发）与一组名字（批量）。
   *
   * 兼容是承诺，不是巧合：字段名不变，只把类型从「一个名字」放宽到「一个或一组」，
   * 所以「一件」这个最常见的调用方一个字都不用改。
   */
  it("请求体：单个名字与一组名字都收，且都归一成一批", () => {
    expect(playerActionBodySchema.parse({ kind: "equip", item: "补丁斗篷" })).toEqual({
      kind: "equip",
      item: "补丁斗篷",
    });
    expect(playerActionBodySchema.parse({ kind: "equip", item: ["斗篷", "短刃"] })).toEqual({
      kind: "equip",
      item: ["斗篷", "短刃"],
    });
    expect(playerActionBodySchema.parse({ kind: "unequip", slot: "armor" })).toEqual({
      kind: "unequip",
      slot: "armor",
    });
    expect(
      playerActionBodySchema.parse({ kind: "unequip", item: "斗篷", slot: ["weapon", "armor"] }),
    ).toEqual({ kind: "unequip", item: "斗篷", slot: ["weapon", "armor"] });
    expect(() => playerActionBodySchema.parse({ kind: "unequip" })).toThrow(
      "unequip 需要道具名或槽位",
    );
    expect(() => playerActionBodySchema.parse({ kind: "equip", item: [] })).toThrow();
    // 目标态：一格给名字、一格给 null，没写的槽不动；一格都不给是形状错误。
    expect(
      playerActionBodySchema.parse({ kind: "wear", slots: { armor: "护甲名", weapon: null } }),
    ).toEqual({ kind: "wear", slots: { armor: "护甲名", weapon: null } });
    expect(() => playerActionBodySchema.parse({ kind: "wear", slots: {} })).toThrow(
      "wear 至少要改一个槽位",
    );
    expect(() => playerActionBodySchema.parse({ kind: "wear", slots: { armor: "  " } })).toThrow();
  });

  it("没穿着的、穿不上的、重复穿同一件，都直接拒绝且不烧回合", async () => {
    const created = await createKeeperGame("换装拒绝测试局");
    const before = await getGameState(handle.db, created.game.slug);

    await expect(
      playerUnequip(handle.db, created.game.slug, "奥德里克", { itemNames: ["闸门钥匙"] }),
    ).rejects.toThrow("你身上没有穿着这件道具");
    await expect(
      playerEquip(handle.db, created.game.slug, "奥德里克", { itemNames: ["闸门钥匙"] }),
    ).rejects.toThrow("这件道具不能穿戴");
    // 已经穿着的那件再穿一次什么都不会变：拒绝，而不是白烧一个回合。
    await expect(
      playerEquip(handle.db, created.game.slug, "奥德里克", { itemNames: ["补丁斗篷"] }),
    ).rejects.toThrow("已经穿着这件道具");
    // 一批里只要有一件不成立，整批不落账：前面那件也不穿上。
    await expect(
      playerEquip(handle.db, created.game.slug, "奥德里克", {
        itemNames: ["闸门钥匙", "补丁斗篷"],
      }),
    ).rejects.toThrow("这件道具不能穿戴");

    const after = await getGameState(handle.db, created.game.slug);
    expect(after.messages).toHaveLength(before.messages.length);
    expect(after.game.clock).toBe(before.game.clock);
  });

  it("没有声明 equip / unequip 的角色被拒时给出定向说明", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "穿脱授权测试局",
      world: BELL_MONASTERY_WORLD,
    });
    // 煤渣的动作表里没有穿脱：工具表里不会出现，控制面硬提交也要说清为什么不行。
    await takeActorControl(handle.db, created.game.slug, "小狗“煤渣”");
    await expect(
      playerEquip(handle.db, created.game.slug, "小狗“煤渣”", { itemNames: ["补丁斗篷"] }),
    ).rejects.toThrow("不会装备：equip 是固有动作");
    await expect(
      playerUnequip(handle.db, created.game.slug, "小狗“煤渣”", { slots: ["armor"] }),
    ).rejects.toThrow("不会卸装：unequip 是固有动作");
  });

  it("同一批里两件要进同一个槽，整批拒绝", async () => {
    const spare = {
      key: "spare-blade",
      name: "备用短刀",
      description: "刀背磨得发亮。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 2, block: 0 },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, inventory: [...actor.inventory, spare] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "同槽两件测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    // 背包里有两把武器：一个槽只放得下一件，先到先得会让结果取决于数组顺序。
    await expect(
      playerEquip(handle.db, created.game.slug, "守烬人", {
        itemNames: ["备用短刀", "裂齿短刃"],
      }),
    ).rejects.toThrow("武器槽一次只能穿一件");

    // 整批拒绝：前面那件也没有穿上。
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment.weapon).toBe("裂齿短刃");
    expect(state.messages).toHaveLength(0);
  });

  /**
   * 目标态换装（`wear`）：玩家专属，一次说清整身要改成什么。
   *
   * 它存在的唯一理由是一回合只收一个动作：命令式表达不了「又穿又脱」，目标态可以。
   * 所以这几条守的是目标态的语义本身——忽略没变的、拒绝整身没变的、按槽位顺序落账。
   */
  it("一次提交同时穿与脱：两者都在同一个动作里落账", async () => {
    const created = await createKeeperGame("目标态换装测试局");
    // 先空出武器槽：下面那一次才能演示「一穿一脱」同批发生。
    await playerUnequip(handle.db, created.game.slug, "奥德里克", { slots: ["weapon"] });

    await playerWear(handle.db, created.game.slug, "奥德里克", {
      slots: { weapon: "掘墓人的铁锹", armor: null },
    });

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(keeper?.equipment).toEqual({ weapon: "掘墓人的铁锹" });
    // 脱下的那件仍在背包里：换装从不搬道具，只改索引。
    expect(keeper?.items.map((item) => item.name)).toContain("补丁斗篷");
    // 一个动作、两条事实：穿一条、脱一条，各写各的（前面那条是空出武器槽的那一次）。
    expect(state.messages.map((message) => message.kind)).toEqual(["unequip", "equip", "unequip"]);
    expect(state.messages.slice(1).map((message) => message.content)).toEqual([
      "奥德里克穿上了掘墓人的铁锹（武器）。",
      "奥德里克卸下了补丁斗篷（护甲）。",
    ]);
  });

  it("目标态与此刻一致的条目被忽略；整身没变才拒绝且不烧回合", async () => {
    const created = await createKeeperGame("目标态幂等测试局");
    // 把此刻这身原样交一次：一格都不会变，拒绝，不留事件、不推进版本。
    const before = await getGameState(handle.db, created.game.slug);
    await expect(
      playerWear(handle.db, created.game.slug, "奥德里克", {
        slots: { armor: "补丁斗篷", weapon: "掘墓人的铁锹" },
      }),
    ).rejects.toThrow("这身没变");
    let state = await getGameState(handle.db, created.game.slug);
    expect(state.messages).toHaveLength(before.messages.length);
    expect(state.game.version).toBe(before.game.version);

    // 一格没变、一格要脱：没变的那格被忽略，不报「已经穿着」。
    await playerWear(handle.db, created.game.slug, "奥德里克", {
      slots: { armor: "补丁斗篷", weapon: null },
    });
    state = await getGameState(handle.db, created.game.slug);
    expect(state.messages.map((message) => message.content)).toEqual([
      "奥德里克卸下了掘墓人的铁锹（武器）。",
    ]);
  });

  it("类目与槽对不上、背包里没有、名字为空，都拒绝", async () => {
    const created = await createKeeperGame("目标态拒绝测试局");
    // 补丁斗篷是护甲，写进武器槽就是「一个槽放什么」这一条规则的事。
    await expect(
      playerWear(handle.db, created.game.slug, "奥德里克", {
        slots: { weapon: "补丁斗篷" },
      }),
    ).rejects.toThrow("不能放进武器槽");
    await expect(
      playerWear(handle.db, created.game.slug, "奥德里克", { slots: { armor: "没有这件" } }),
    ).rejects.toThrow("actor 没有这件道具");
    await expect(
      playerWear(handle.db, created.game.slug, "奥德里克", { slots: { armor: "  " } }),
    ).rejects.toThrow("wear 的 armor");
  });

  it("没声明 wear 的角色不能用目标态换装", async () => {
    const created = await createKeeperGame("目标态授权测试局");
    // 小狗“煤渣”内容里没有换装：硬提交要说清为什么不行。
    await takeActorControl(handle.db, created.game.slug, "小狗“煤渣”");
    await expect(
      playerWear(handle.db, created.game.slug, "小狗“煤渣”", { slots: { armor: "补丁斗篷" } }),
    ).rejects.toThrow("不会换装：wear 是固有动作");
  });

  it("模型那一侧提交不了目标态换装：它不是「内容没声明」", async () => {
    const created = await createKeeperGame("目标态模型侧测试局");
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    // 同一个动作、同一个角色：走模型回合的落账路径（没有 control: "player"）就被拒，
    // 理由是「玩家专属」，而不是「内容里没声明」——两句话说的是两件事。
    const settled = await settleActorPlan(
      handle.db,
      state.game.id,
      keeper?.id ?? "",
      { actions: [{ kind: "wear", slots: { armor: null } }] },
      true,
    );
    expect(settled.ok).toBe(false);
    expect(settled.rejection).toContain("玩家专属动作");
  });

  it("空槽位不能卸下", async () => {
    const created = await createKeeperGame("空槽位测试局");
    await expect(
      playerUnequip(handle.db, created.game.slug, "奥德里克", { slots: ["accessory"] }),
    ).rejects.toThrow("槽没有装备");
  });

  it("同槽再穿一件是替换：旧装备退回背包，外观不动", async () => {
    const spare = {
      key: "spare-blade",
      name: "备用短刀",
      description: "刀背磨得发亮。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 2, block: 0 },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, inventory: [...actor.inventory, spare] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "同槽替换测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const appearanceBefore = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人")?.appearance.text;

    // 背包里已有裂齿短刃，换成备用短刀。
    await playerEquip(handle.db, created.game.slug, "守烬人", { itemNames: ["备用短刀"] });
    let state = await getGameState(handle.db, created.game.slug);
    const afterFirst = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(afterFirst?.equipment.weapon).toBe("备用短刀");

    // 再穿回裂齿短刃：不报错、不需要先卸下，槽位直接替换。
    await playerEquip(handle.db, created.game.slug, "守烬人", { itemNames: ["裂齿短刃"] });
    state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment.weapon).toBe("裂齿短刃");
    // 被替换下来的装备仍在背包里，没有丢也没有重复穿戴。
    expect(keeper?.items.map((item) => item.name).sort()).toEqual([
      "备用短刀",
      "旧羊毛斗篷",
      "裂齿短刃",
    ]);
    expect(Object.values(keeper?.equipment ?? {}).filter((name) => name === "备用短刀")).toEqual(
      [],
    );
    // 换装只改索引：外观快照保持原样，不触发任何推理。
    expect(keeper?.appearance.text).toBe(appearanceBefore);
    // 公共事件流按次记，不做「净变化」归并：两次换装就是两条。
    expect(state.messages.map((message) => message.kind)).toEqual(["equip", "equip"]);
    // 「换一下」要写在文里：被换下的那件仍留着，但世界要知道换的是谁。
    expect(state.messages.map((message) => message.content)).toEqual([
      "守烬人穿上了备用短刀（武器），换下了裂齿短刃。",
      "守烬人穿上了裂齿短刃（武器），换下了备用短刀。",
    ]);
  });

  it("同舞台名单列出已穿戴装备，回合输入直接可读", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "名单穿戴测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "奥德里克");
    const state = await getGameState(handle.db, created.game.slug);
    const cinder = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "小狗“煤渣”");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === cinder?.id),
    );
    if (!cinder || !stage) {
      throw new Error("缺少墓园夹具");
    }

    const input = buildActorTurnInput(state, { actor: cinder, stage });
    expect(input).toContain("武器：掘墓人的铁锹");
    expect(input).toContain("护甲：补丁斗篷");
    expect(describeStageForActor(state, { actor: cinder, stage })).toContain("武器：掘墓人的铁锹");
  });

  it("主角亮出武器后，同舞台名单能看到，但换装过程不公开", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "亮武器测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerMove(handle.db, created.game.slug, "无名者", { targetStageRef: "墓园" });
    await playerEquip(handle.db, created.game.slug, "无名者", { itemNames: ["撬弯的棺钉"] });

    const state = await getGameState(handle.db, created.game.slug);
    const cinder = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "小狗“煤渣”");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === cinder?.id),
    );
    if (!cinder || !stage) {
      throw new Error("缺少墓园夹具");
    }

    const input = buildActorTurnInput(state, { actor: cinder, stage });
    expect(input).toContain("武器：撬弯的棺钉");
    // 换装本身不写旁观者记忆，也不产生公共事件；旁人看的是外观结果。
    const memories = await getGameMemories(handle.db, created.game.id);
    const seen =
      memories
        .find((memory) => memory.name === "小狗“煤渣”")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(seen).not.toContain("穿上了撬弯的棺钉");
    expect(seen).not.toContain("无名者");
  });

  it("不参与外观的饰品不进名单，穿脱也不产生公共事件", async () => {
    const world = {
      ...BELL_MONASTERY_WORLD,
      actors: BELL_MONASTERY_WORLD.actors.map((actor) => ({
        ...actor,
        inventory: actor.inventory.map((item) =>
          item.name === "颈上的断链" ? { ...item, appearsInAppearance: false } : item,
        ),
      })),
    };
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "隐藏饰品名单测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerMove(handle.db, created.game.slug, "无名者", { targetStageRef: "墓园" });

    let state = await getGameState(handle.db, created.game.slug);
    const cinder = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "小狗“煤渣”");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === cinder?.id),
    );
    const nameless = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "无名者");
    if (!cinder || !stage || !nameless) {
      throw new Error("缺少墓园夹具");
    }

    // 别人只看得到参与外观的穿戴；自己仍知道自己戴着什么。
    const input = buildActorTurnInput(state, { actor: cinder, stage });
    expect(input).toContain("护甲：发黄的裹尸布");
    expect(input).not.toContain("颈上的断链");
    expect(describeStageForActor(state, { actor: cinder, stage })).not.toContain("颈上的断链");
    expect(describeSelf(nameless)).toContain("颈上的断链");

    // 卸下：公共事件流照常记一条（上帝视角），但旁人没有对应的观察与记忆，
    // 也没有外观行——不参与外观的饰品，世界面上什么都不变。
    await playerUnequip(handle.db, created.game.slug, "无名者", { slots: ["accessory"] });
    state = await getGameState(handle.db, created.game.slug);
    expect(
      state.messages.filter(
        (message) => message.kind === "unequip" && message.content.includes("颈上的断链"),
      ),
    ).toHaveLength(1);
    expect(state.messages.some((message) => message.kind === "appearance")).toBe(false);
    const memories = await getGameMemories(handle.db, created.game.id);
    const seen =
      memories
        .find((memory) => memory.name === "小狗“煤渣”")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(seen).not.toContain("卸下了颈上的断链");
    const own =
      memories
        .find((memory) => memory.name === "无名者")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(own).toContain("你卸下了颈上的断链");
  });

  it("提供 inferenceService 时，换装在事务外补一次外观推理", async () => {
    const created = await createKeeperGame("换装推外观测试局");
    const service = new AppearanceSubmitService("只穿旧衬衣，腰间别着铁锹。");
    const removed = await playerUnequip(
      handle.db,
      created.game.slug,
      "奥德里克",
      { slots: ["armor"] },
      { inferenceService: service },
    );
    expect(removed.ok).toBe(true);
    // 玩家路径没有规划 loop，只有这一次外观 loop。
    expect(service.calls).toBe(1);
    expect(service.input).toContain("人类:");
    expect(service.input).not.toContain("补丁斗篷");

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(keeper?.appearance.text).toBe("只穿旧衬衣，腰间别着铁锹。");
    expect(keeper?.equipment.armor).toBeUndefined();

    // 新外观已广播给同舞台知道名字的煤渣。
    const memories = await getGameMemories(handle.db, created.game.id);
    const seen =
      memories
        .find((memory) => memory.name === "小狗“煤渣”")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(seen).toContain("只穿旧衬衣，腰间别着铁锹。");
  });

  it("NPC 换装是规划与外观两个 loop", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "NPC换装双循环测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const planner = new UnequipPlanService();
    const appearance = new AppearanceSubmitService("空着手，旧斗篷还披在肩上。");
    const turn = await runActorTurn(handle.db, created.game.slug, "奥德里克", {
      service: planner,
      inferenceService: appearance,
    });
    expect(turn.ok).toBe(true);
    expect(planner.calls).toBe(1);
    expect(appearance.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "奥德里克");
    expect(keeper?.equipment.weapon).toBeUndefined();
    expect(keeper?.appearance.text).toBe("空着手，旧斗篷还披在肩上。");

    // 公共事件流与玩家入口完全同路：NPC 自己换装也留下穿脱一条与外观一条。
    expect(state.messages.map((message) => message.kind)).toEqual(["unequip", "appearance"]);
    expect(state.messages[0]?.content).toBe("奥德里克卸下了掘墓人的铁锹（武器）。");
    expect(state.messages[1]?.content).toBe("奥德里克的可见外观变了：空着手，旧斗篷还披在肩上。");
    expect(state.messages.every((message) => message.sourceActorId === keeper?.id)).toBe(true);
  });

  /** 同舞台多人的一条线路：NPC 换装 → 外观重算 → 另一个人的投影与游标。 */
  it("同舞台里一个人换装：另一个观看者立刻读到新外观，游标也往前走了两条", async () => {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name: "同舞台换装线路测试局",
      world: BELL_MONASTERY_WORLD,
    });

    // 换装前：煤渣和奥德里克同处墓园，是这件事的另一双眼睛。
    const before = await getActorView(handle.db, created.game.slug, "小狗“煤渣”");
    const keeperBefore = before.stage.actors.find((actor) => actor.name === "奥德里克");
    expect(keeperBefore?.appearance).not.toContain("补丁");

    const turn = await runActorTurn(handle.db, created.game.slug, "奥德里克", {
      service: new UnequipPlanService(),
      inferenceService: new AppearanceSubmitService("铁锹靠在墙边，旧斗篷上的补丁叠着补丁。"),
    });
    expect(turn.ok).toBe(true);

    // 客户端要的两样都在这一份投影里：新的外观（泡泡的判据）与往前走的游标（未读数）。
    const after = await getActorView(handle.db, created.game.slug, "小狗“煤渣”");
    const keeperAfter = after.stage.actors.find((actor) => actor.name === "奥德里克");
    expect(keeperAfter?.appearance).toBe("铁锹靠在墙边，旧斗篷上的补丁叠着补丁。");
    expect(after.messageCursor - before.messageCursor).toBe(2);

    // 两条都在公共事件流上：穿脱一条、外观一条，来源都是换装的那个人。
    const state = await getGameState(handle.db, created.game.slug);
    const fresh = state.messages.slice(-2);
    expect(fresh.map((message) => message.kind)).toEqual(["unequip", "appearance"]);
    expect(fresh.every((message) => message.sourceActorId === keeperAfter?.actorId)).toBe(true);
    expect(fresh.every((message) => message.visibility === "stage")).toBe(true);
  });
});

/** 只提交一个外观的假服务；calls 用来数外观 loop。 */
class AppearanceSubmitService implements ChatCompletionService {
  calls = 0;
  input = "";

  constructor(private readonly appearance: string) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    this.input = request.inputMessage;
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

/** 只提交一个卸装计划的假服务；calls 用来数规划 loop。 */
class UnequipPlanService implements ChatCompletionService {
  calls = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: {
          name: "unequip",
          arguments: JSON.stringify({ itemNames: ["掘墓人的铁锹"] }),
        },
      },
      { id: randomUUID(), type: "function", function: { name: "submit_plan", arguments: "{}" } },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}
