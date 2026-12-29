import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import {
  BELL_MONASTERY_WORLD,
  BROKEN_BRIDGE_INN_WORLD,
  CROW_GRAVE_WORLD,
} from "../seeds/dark-fantasy";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { findActorByName } from "../src/game/actor-state/locate";
import { getActorLog, getActorView } from "../src/game/client-view/actor";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { DEVELOPER_USER } from "../src/identity";
import { buildActorTurnInput } from "./actor-turn-input";
import { playerTurn } from "./player-turn";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 观看者投影：客户端要按角色视角展示时，读这个角色的记忆（本来就按观察者渲染过），
 * 而不是重新渲染公共事件流——后者的文本在写入时就已含名字。
 */
describe.skipIf(!testDatabaseUrl)("actor view", () => {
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

  it("projects the stage and log through the viewer's knowledge", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "观看者投影测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    // 煤渣认识奥德里克，但没见过无名者的名字。
    const view = await getActorView(handle.db, created.game.slug, "小狗“煤渣”");
    expect(view.viewer.name).toBe("小狗“煤渣”");
    expect(view.stage?.name).toBe("墓园");
    // 人在里面 ⇒ 一定去过：当前舞台总在已知世界里，人数就是在场名单的长度。
    const here = view.knownWorld.places.find((place) => place.stageId === view.stage?.id);
    expect(here?.name).toBe("墓园");
    expect(here?.visited).toBe(true);
    expect(here?.headcount).toBe(view.stage?.actors.length);
    // 三个出口都没去过：投影只给展示占位与舞台序号，名字与人数都还是空的。
    expect(view.stage?.exits.map((exit) => exit.name)).toEqual([null, null, null]);
    expect(view.stage?.exits.every((exit) => Number.isInteger(exit.stageSeq))).toBe(true);
    expect(view.stage?.exits.every((exit) => exit.displayLabel === "未探明地点")).toBe(true);
    expect(view.stage?.exits.every((exit) => exit.headcount === null)).toBe(true);
    // 通路上的联通也一样：本端通路写得出来，通向哪的名字要走过才有。
    const stairs = view.stage?.gates.find((gate) => gate.key === "cellar-stairs");
    expect(stairs?.passages).toHaveLength(1);
    expect(stairs?.passages[0]).toMatchObject({
      stageSeq: expect.any(Number),
      name: null,
      displayLabel: "未探明地点",
      passage: "open",
    });
    // 已知世界是「站在去过的地方看出去」的那一块：墓园 + 三扇门后头。
    // 门后头还没去过：只有展示占位，没有名字，也没有人数。
    expect(
      view.knownWorld.places.map((place) => [place.stageId === view.stage?.id, place.name]),
    ).toEqual([
      [true, "墓园"],
      [false, null],
      [false, null],
      [false, null],
    ]);
    // 舞台序号与展示占位永远在：没去过的地方，界面上能写的就只有它。
    expect(view.knownWorld.places.every((place) => Number.isInteger(place.stageSeq))).toBe(true);
    expect(view.knownWorld.places.every((place) => place.displayLabel.length > 0)).toBe(true);
    // 通路按方向给，只在站在那一头时才看得见：这三条都是从墓园看出去的。
    expect(view.knownWorld.passages.every((passage) => passage.from === view.stage?.id)).toBe(true);
    // 锚点是公共名字，不走观察者遮蔽。
    // 事件流走到第几条：客户端拿它减掉自己读到的位置，就是「记录」上的未读数。
    expect(view.messageCursor).toBeGreaterThan(0);
    // 每条通路带几条联通：坑沿只上不下，那个方向不存在，所以它身上一条也没有。
    expect(view.stage?.gates.map((gate) => [gate.key, gate.name, gate.passages.length])).toEqual([
      ["lock", "北侧闸门", 1],
      ["cellar-stairs", "西侧石阶", 1],
      ["crematorium-door", "东侧木门", 1],
      ["pit-edge", "坑沿", 0],
    ]);
    // 墓园的通路与锚点分列。
    expect(view.stage?.anchors).toEqual([]);
    expect(view.stage?.gates[0]?.scenery).toMatchObject({
      name: "锁孔",
      kind: "scenery",
      kindLabel: "布景",
      look: "墓园北侧的铁闸门，门板上的锁孔边缘磨得发亮。",
      reads: [],
    });

    const self = view.stage?.actors.find((actor) => actor.self);
    expect(self?.actorId).toBe(view.viewer.actorId);
    // 称呼与外观分开：标题用 name，整段外观留在 appearance 里。
    expect(self?.name).toBe("小狗“煤渣”");
    expect(self?.signatureSeq).toEqual(expect.any(Number));

    const odric = view.stage?.actors.find((actor) => actor.name === "奥德里克");
    expect(odric?.name).toBe("奥德里克");
    expect(odric?.appearance.length).toBeGreaterThan(0);

    // 名单里每一位都带面板读数：自己那一格与 `viewer` 一致，旁人同粒度。
    expect(self?.sheet).toEqual({
      hp: view.viewer.hp,
      stats: view.viewer.stats,
      finals: view.viewer.finals,
      items: view.viewer.items,
      equipmentSlots: view.viewer.equipmentSlots,
      statusEffects: view.viewer.statusEffects,
      concealed: view.viewer.concealed,
    });
    expect(odric?.sheet.stats.map((stat) => stat.key)).toEqual(
      view.viewer.stats.map((stat) => stat.key),
    );
    expect(odric?.sheet.finals.map((read) => read.key)).toEqual(["damage", "block"]);
    expect(odric?.sheet.equipmentSlots).toEqual(view.viewer.equipmentSlots);
    expect(odric?.sheet.items.length).toBeGreaterThan(0);

    // 自己的面板：生命、源属性现值、身上的道具，一次给全。
    expect(view.viewer.hp).toBeGreaterThan(0);
    expect(view.viewer.stats.map((stat) => stat.key)).toEqual([
      "maxHp",
      "strength",
      "wisdom",
      "agility",
    ]);
    expect(view.viewer.stats.find((stat) => stat.key === "maxHp")?.label).toBe("最大生命");
    // 煤渣身上没东西，所以道具这一段用带道具的奥德里克验。
    expect(view.viewer.items).toEqual([]);
    const keeper = await getActorView(handle.db, created.game.slug, "奥德里克");
    expect(keeper.viewer.items.length).toBeGreaterThan(0);
    expect(keeper.viewer.items[0]?.kindLabel.length).toBeGreaterThan(0);

    // 不认识的：展示退回未命名者，外观照样给。
    const stranger = view.stage?.actors.find((actor) => actor.appearance.includes("裹尸布"));
    expect(stranger?.signatureSeq).toEqual(expect.any(Number));
    expect(stranger?.name).toBe("未命名者");
    expect(JSON.stringify(view.stage?.actors)).not.toContain("无名者");

    const perceived = await getActorLog(handle.db, created.game.slug, "小狗“煤渣”");
    expect(perceived.owner.name).toBe("小狗“煤渣”");
    const log = perceived.entries.map((entry) => entry.content).join("\n");
    expect(log).toContain("裹尸布");
    expect(log).not.toContain("无名者");
    // 行动反馈与观察也走世界面：`#` 只是普通文本，不再被拦截或改写。
    expect(log).not.toContain("舞台.");
    // 认得的人：称呼、签名序号与形态都给出来，身份锚在签名上。
    expect(view.names).toEqual([
      {
        name: "奥德里克",
        signatureSeq: expect.any(Number),
        form: expect.stringContaining("人类"),
        source: "content",
        learnedAt: null,
      },
    ]);
  });

  it("moves by stageId or name and rejects unknown stages", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "观看者移动测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");

    const before = await getActorView(handle.db, created.game.slug, "无名者");
    const exit = before.stage?.exits[0];
    expect(exit?.stageId).toBeTruthy();

    const moved = await playerTurn(handle.db, created.game.slug, "无名者", {
      kind: "move",
      to: exit?.stageId as string,
    });
    expect(moved.ok).toBe(true);

    const after = await getActorView(handle.db, created.game.slug, "无名者");
    expect(after.stage?.name).toBe("墓园");

    // 名字就是名字：`焚尸房` 可以直接当移动目标。
    expect(
      (await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "焚尸房" })).ok,
    ).toBe(true);

    // 去过的地方才有名字：焚尸房那扇通回墓园的门，现在写着「墓园」。
    const inCrematorium = await getActorView(handle.db, created.game.slug, "无名者");
    expect(inCrematorium.stage?.exits.some((exit) => exit.name === "墓园")).toBe(true);
    await expect(
      playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "不存在的地方" }),
    ).rejects.toThrow(/舞台不存在/);
  });

  it("道具带穿戴读数：能穿的说槽位，穿着的说穿在哪", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "穿戴读数测试局",
      world: BROKEN_BRIDGE_INN_WORLD,
    });

    const view = await getActorView(handle.db, created.game.slug, "无名旅人");
    const byName = new Map(view.viewer.items.map((item) => [item.name, item]));

    // 槽位表是固定的三行，顺序即展示顺序；空槽也在这里，不靠道具反推。
    expect(view.viewer.equipmentSlots).toEqual([
      { key: "weapon", label: "武器" },
      { key: "armor", label: "护甲" },
      { key: "accessory", label: "饰品" },
    ]);

    // 开局只穿旧斗篷：斗篷在护甲，饰品槽空着。穿着的道具不离开背包，所以它仍在清单里。
    expect(byName.get("旧斗篷")?.wornSlot).toEqual({ key: "armor", label: "护甲" });
    expect(byName.get("灰羊毛围巾")?.wornSlot).toBeUndefined();
    // 备用的三件没穿：只给「该去的槽」，界面据此出「装备」按钮。
    expect(byName.get("羊毛斗篷")).toMatchObject({
      wearableSlot: { key: "armor", label: "护甲" },
    });
    expect(byName.get("羊毛斗篷")?.wornSlot).toBeUndefined();
    expect(byName.get("灰羊毛围巾")?.wearableSlot).toEqual({ key: "accessory", label: "饰品" });
    expect(byName.get("贴身的骨符")?.wearableSlot).toEqual({ key: "accessory", label: "饰品" });

    // 读数按值发言：护甲读出格挡，饰品什么都没有，所以同一种写法就够。
    expect(byName.get("旧斗篷")?.reads).toEqual([{ label: "格挡", value: 1 }]);
    expect(byName.get("羊毛斗篷")?.reads).toEqual([{ label: "格挡", value: 2 }]);
    expect(byName.get("灰羊毛围巾")?.reads).toEqual([]);
    expect(byName.get("贴身的骨符")?.reads).toEqual([]);

    // 舞台与锚点上的道具没有穿戴这回事：同一件放在地上时不带槽位读数。
    const stageItems = view.stage?.anchors.flatMap((anchor) => anchor.items) ?? [];
    expect(stageItems.every((item) => item.wornSlot === undefined)).toBe(true);
  });

  it("状态效果带时长与它改了什么：看不看得见只看有没有可见文本", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "状态效果投影测试局",
      world: BROKEN_BRIDGE_INN_WORLD,
    });

    const view = await getActorView(handle.db, created.game.slug, "无名旅人");
    // 旅人开局不带效果；淋着雨进屋的戈特带着一条，时长照角色行原样给。
    expect(view.viewer.statusEffects).toEqual([]);
    const gott = view.stage?.actors.find((actor) => actor.form.includes("毡帽"));
    expect(gott?.sheet.statusEffects).toEqual([
      {
        key: "drenched",
        name: "淋湿",
        content: "从桥头到门口那几步路，雨灌满了衣领；现在肩膀还在往下洇水。",
        duration: 3,
        appearance: "旧外套肩头洇着深色，毡帽边沿塌了一圈，鞋面上全是泥点。",
        mode: "static",
        // 声明了可见文本：这条效果本来就写在别人的外观里。
        participatesInAppearance: true,
        stats: [],
        turnReads: [],
      },
    ]);

    // 尸毒：没有可见文本，别人看不出来；改的是每回合的伤害，不是属性。
    const plagued = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "状态效果投影测试局·尸毒",
      world: CROW_GRAVE_WORLD,
    });
    const eli = await getActorView(handle.db, plagued.game.slug, "拾骨人伊莱");
    expect(eli.viewer.statusEffects).toEqual([
      {
        key: "grave-rot",
        name: "尸毒",
        content: "旧疤边缘渗出发黑的水，骨头缝里像有细小的牙在咬。",
        duration: 3,
        mode: "static",
        participatesInAppearance: false,
        stats: [],
        turnReads: [{ label: "每回合伤害", value: 2 }],
      },
    ]);
  });

  it("keeps stage items free of type prefixes", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "观看者道具测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "焚尸房" });

    const view = await getActorView(handle.db, created.game.slug, "无名者");
    expect(view.stage?.name).toBe("焚尸房");
    // 内容里是 `松脂火把`，角色看到的就是这个名字本身。
    expect(view.stage?.anchors.flatMap((anchor) => anchor.items).map((item) => item.name)).toEqual([
      "松脂火把",
    ]);
  });
  it("让去过钟窖的鼠王认得那道封着的门，别人看不见", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "封着出口的记性测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const slug = created.game.slug;
    await takeActorControl(handle.db, slug, "无名者");
    await playerTurn(handle.db, slug, "无名者", { kind: "move", to: "墓园" });
    await playerTurn(handle.db, slug, "无名者", { kind: "move", to: "地窖" });

    // 鼠王从钟窖里钻出来过：它记得那道门，所以看得到名字，但仍然过不去。
    const king = await getActorView(handle.db, slug, "鼠王");
    expect(king.stage?.sealedExits.map((exit) => exit.name)).toEqual(["钟窖"]);
    expect(king.stage?.exits.map((exit) => exit.name)).not.toContain("钟窖");

    // 无名者没去过：钟窖对它连「封着的出口」都不是。
    const player = await getActorView(handle.db, slug, "无名者");
    expect(player.stage?.sealedExits).toEqual([]);

    const state = await getGameState(handle.db, slug);
    const kingPrompt = buildActorTurnInput(state, findActorByName(state, "鼠王"));
    expect(kingPrompt).toContain("记得封着的出口");
    expect(kingPrompt).toContain("钟窖");
    const playerPrompt = buildActorTurnInput(state, findActorByName(state, "无名者"));
    expect(playerPrompt).not.toContain("记得封着的出口");
    expect(playerPrompt).not.toContain("钟窖");
  });
});
