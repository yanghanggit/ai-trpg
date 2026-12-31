import { describe, expect, it } from "vitest";
import { innFixtures, innHistory } from "./brokenBridgeInn";

/**
 * 钉住 fixture 与 `apps/server/seeds/dark-fantasy/broken-bridge-inn.ts` 对得上的那些事实：
 * 三个舞台连成环、三人在炉厅、旅人谁也不认识、换装只改外观。
 */
describe("断桥客栈 fixture", () => {
  const view = innFixtures.active;

  it("三个舞台连成环：炉厅开着两个出口，三人都在这", () => {
    expect(view.stage.name).toBe("炉厅");
    // 两扇门都还没走过：只有舞台序号与展示占位，名字与人数都还不知道。
    expect(view.stage.exits.map((exit) => [exit.name, exit.stageSeq, exit.headcount])).toEqual([
      [null, 5, null],
      [null, 6, null],
    ]);
    expect(view.stage.sealedExits).toEqual([]);
    expect(view.stage.actors).toHaveLength(3);
    expect(view.stage.zones).toHaveLength(2);
    expect(view.stage.gates).toHaveLength(2);
    expect(view.stage.gates.map((gate) => gate.name)).toEqual(["店门", "皮帘矮门"]);
    expect(view.stage.gates.every((gate) => gate.items.length === 0)).toBe(true);
    // 已知世界：炉厅 + 两扇门后头（只有展示占位），两条门都通着。
    expect(
      view.knownWorld.places.map((place) => [place.name, place.stageSeq, place.visited]),
    ).toEqual([
      ["炉厅", 4, true],
      [null, 5, false],
      [null, 6, false],
    ]);
    // 只到过炉厅：看得见的是它那两扇门，不是整张世界的图。
    expect(view.knownWorld.passages).toEqual([
      { from: "st1", to: "st2", passage: "open" },
      { from: "st1", to: "st3", passage: "open" },
    ]);
  });

  it("走到别的舞台：只有自己跟过来，走过的舞台记进地图", () => {
    const kitchen = innFixtures.kitchen;
    expect(kitchen.stage.name).toBe("灶房");
    expect(kitchen.stage.actors.map((actor) => actor.self)).toEqual([true]);
    // 来路认得（那两个人还留在炉厅），后院还没去过。
    expect(kitchen.stage.exits.map((exit) => [exit.name, exit.headcount])).toEqual([
      ["炉厅", 2],
      [null, null],
    ]);
    expect(
      kitchen.knownWorld.places.filter((place) => place.visited).map((place) => place.name),
    ).toEqual(["炉厅", "灶房"]);

    const yard = innFixtures.yard;
    expect(yard.stage.name).toBe("后院");
    expect(yard.stage.zones).toEqual([]);
    expect(yard.stage.gates).toHaveLength(2);
    expect(yard.stage.gates.map((gate) => gate.name)).toEqual(["檐下的门", "皮帘门"]);
    expect(yard.stage.gates.every((gate) => gate.items.length === 0)).toBe(true);
    expect(yard.stage.exits.map((exit) => exit.name)).toEqual(["炉厅", "灶房"]);
    // 三处都去过：三条边（六条有向通路）都在图上——这是「世界的连通」，与我站在哪儿无关。
    expect(
      yard.knownWorld.places.filter((place) => place.visited).map((place) => place.name),
    ).toEqual(["炉厅", "灶房", "后院"]);
    expect(yard.knownWorld.passages).toHaveLength(6);
    // 淋湿之后的那一段是投影给的外观，画布上的自己读同一段。
    expect(yard.viewer.appearance).not.toBe(view.viewer.appearance);
    expect(yard.stage.actors[0]?.appearance).toBe(yard.viewer.appearance);
  });

  it("旅人谁也不认识：另外两个人只有未命名展示，称呼账是空的", () => {
    const others = view.stage.actors.filter((actor) => !actor.self);

    // 种子里没有一条以旅人为观察者的 `signatureNames`：展示名退回未命名者。
    expect(others.map((actor) => [actor.signatureSeq, actor.name])).toEqual([
      [2, "未命名者"],
      [3, "未命名者"],
    ]);
    expect(view.names).toEqual([]);
    // 自己的引用是真名：自己知道自己是谁。
    expect(view.stage.actors.find((actor) => actor.self)?.signatureSeq).toBe(1);
  });

  it("记过称呼之后：卡面换成旅人的叫法，称呼账上两条", () => {
    const named = innFixtures.named;

    expect(named.stage.actors.map((actor) => [actor.signatureSeq, actor.name])).toEqual([
      [1, "无名旅人"],
      [2, "掌柜的"],
      [3, "盐贩子"],
    ]);
    expect(named.names.map((entry) => [entry.name, entry.signatureSeq, entry.source])).toEqual([
      ["掌柜的", 2, "self"],
      ["盐贩子", 3, "self"],
    ]);
    expect(named.game.version).toBeGreaterThan(view.game.version);
  });

  it("两个人都被叫成同一个称呼：标题仍写称呼，标记 unnamed", () => {
    const same = innFixtures.sameName;

    expect(same.stage.actors.slice(1).map((actor) => [actor.signatureSeq, actor.name])).toEqual([
      [2, "客人"],
      [3, "客人"],
    ]);
    expect(same.names.map((entry) => entry.name)).toEqual(["客人", "客人"]);
  });

  it("换装改外观与穿戴读数，随身道具一件不少", () => {
    const changed = innFixtures.changed;
    const wornIn = (items: typeof view.viewer.items) =>
      items.filter((item) => item.wornSlot !== undefined).map((item) => item.name);

    expect(changed.viewer.appearance).not.toBe(view.viewer.appearance);
    expect(changed.game.version).toBeGreaterThan(view.game.version);
    // 穿着的仍在随身道具里：换装换的是「穿在哪」，不是东西在不在这。
    expect(changed.viewer.items).toHaveLength(5);
    expect(changed.viewer.items.map((item) => item.name)).toEqual(
      view.viewer.items.map((item) => item.name),
    );
    expect(wornIn(view.viewer.items)).toEqual(["旧斗篷", "灰羊毛围巾"]);
    expect(wornIn(changed.viewer.items)).toEqual(["羊毛斗篷"]);
  });

  it("随身道具塞满：手牌够多，能真的横向滚", () => {
    const packed = innFixtures.packed;
    const unworn = packed.viewer.items.filter((item) => item.wornSlot === undefined);

    // 两件仍穿在身上；包里十五件，加上主角卡，一屏放不下。
    expect(packed.viewer.items).toHaveLength(17);
    expect(unworn).toHaveLength(15);
    expect(unworn.map((item) => item.name)).toEqual(
      expect.arrayContaining(["羊毛斗篷", "贴身的骨符", "短刀", "缺口的陶片"]),
    );
  });

  it("行李里那柄短刀：武器槽空着，穿上的路留着", () => {
    const weapons = view.viewer.items.filter((item) => item.kind === "weapon");
    expect(weapons.map((item) => item.name)).toEqual(["短刀"]);
    expect(weapons[0]?.wearableSlot).toEqual({ key: "weapon", label: "武器" });
    // 开局空着手：武器槽是暗的，牌在手里，穿上之后才借得出挥击。
    expect(view.viewer.items.some((item) => item.wornSlot?.key === "weapon")).toBe(false);
  });

  it("记录里三种说话都在，耳语只有目标收得到", () => {
    const kinds = innHistory.active.map((entry) => entry.kind);

    expect(kinds).toContain("say");
    expect(kinds).toContain("whisper");
    expect(kinds).toContain("announce");
    const whispers = innHistory.active.filter((entry) => entry.kind === "whisper");
    expect(whispers.length).toBeGreaterThan(0);
    // 受众（只有当事人知道）由服务端按 kind 派生，不在行上；这里只钉「耳语是点对点的」。
    expect(
      whispers.every((entry) => entry.targetActorId !== null && entry.sourceActorId !== null),
    ).toBe(true);
  });
});
