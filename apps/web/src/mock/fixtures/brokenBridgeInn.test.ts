import { describe, expect, it } from "vitest";
import { innFixtures, innHistory } from "./brokenBridgeInn";

/**
 * 这套 fixture 是页面开发的常驻场景，所以把它的形状也钉住：
 * 三个舞台连成环、三人在炉厅、称呼按观察者渲染、换装只改外观。
 *
 * 内容层改动（`apps/server/seeds/dark-fantasy/broken-bridge-inn.ts`）后如果这里挂了，
 * 说明 mock 又落后于剧本了。
 */
describe("断桥客栈 fixture", () => {
  const view = innFixtures.active;

  it("三个舞台连成环：炉厅开着两个出口，三人都在这", () => {
    expect(view.stage.name).toBe("炉厅");
    expect(view.stage.exits.map((exit) => exit.name)).toEqual(["灶房", "后院"]);
    expect(view.stage.sealedExits).toEqual([]);
    expect(view.stage.actors).toHaveLength(3);
    expect(view.stage.anchors).toHaveLength(4);
    expect(view.visitedStages).toHaveLength(1);
  });

  it("走到别的舞台：只有自己跟过来，走过的舞台记进地图", () => {
    const kitchen = innFixtures.kitchen;
    expect(kitchen.stage.name).toBe("灶房");
    expect(kitchen.stage.actors.map((actor) => actor.self)).toEqual([true]);
    expect(kitchen.stage.exits.map((exit) => exit.name)).toEqual(["炉厅", "后院"]);
    expect(kitchen.visitedStages.map((place) => place.name)).toEqual(["炉厅", "灶房"]);

    const yard = innFixtures.yard;
    expect(yard.stage.name).toBe("后院");
    expect(yard.stage.anchors).toHaveLength(5);
    expect(yard.stage.exits.map((exit) => exit.name)).toEqual(["炉厅", "灶房"]);
    expect(yard.visitedStages.map((place) => place.name)).toEqual(["炉厅", "灶房", "后院"]);
    // 淋湿之后的那一段是投影给的外观，画布上的自己读同一段。
    expect(yard.viewer.appearance).not.toBe(view.viewer.appearance);
    expect(yard.stage.actors[0]?.appearance).toBe(yard.viewer.appearance);
  });

  it("称呼按观察者渲染：旅人只认「掌柜的」「盐贩子」", () => {
    const callNames = view.stage.actors.filter((actor) => !actor.self).map((actor) => actor.name);

    expect(callNames).toEqual(["掌柜的", "盐贩子"]);
    expect(view.names.map((name) => name.name)).toEqual(callNames);
    // 自己的引用是真名，别人的是称呼：这正是「名字就是地址」在界面上的样子。
    expect(view.stage.actors.find((actor) => actor.self)?.token).toBe("无名旅人");
  });

  it("换装改外观与穿戴读数，背包一件不少", () => {
    const changed = innFixtures.changed;
    const wornIn = (items: typeof view.viewer.items) =>
      items.filter((item) => item.wornSlot !== undefined).map((item) => item.name);

    expect(changed.viewer.appearance).not.toBe(view.viewer.appearance);
    expect(changed.game.version).toBeGreaterThan(view.game.version);
    // 穿着的仍在背包里：换装换的是「穿在哪」，不是东西在不在这。
    expect(changed.viewer.items).toHaveLength(5);
    expect(changed.viewer.items.map((item) => item.name)).toEqual(
      view.viewer.items.map((item) => item.name),
    );
    expect(wornIn(view.viewer.items)).toEqual(["旧斗篷", "灰羊毛围巾"]);
    expect(wornIn(changed.viewer.items)).toEqual(["羊毛斗篷"]);
  });

  it("行囊塞满：手牌够多，能真的横向滚", () => {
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
