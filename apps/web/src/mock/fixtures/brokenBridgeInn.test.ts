import { describe, expect, it } from "vitest";
import { innFixtures, innHistory } from "./brokenBridgeInn";

/**
 * 这套 fixture 是页面开发的常驻场景，所以把它的形状也钉住：
 * 单房间、三人在场、称呼按观察者渲染、换装只改外观。
 *
 * 内容层改动（`apps/server/seeds/dark-fantasy/broken-bridge-inn.ts`）后如果这里挂了，
 * 说明 mock 又落后于剧本了。
 */
describe("断桥客栈 fixture", () => {
  const view = innFixtures.active;

  it("一间炉厅：没有出口，三人在场", () => {
    expect(view.stage.exits).toEqual([]);
    expect(view.stage.sealedExits).toEqual([]);
    expect(view.stage.actors).toHaveLength(3);
    expect(view.visitedStages).toHaveLength(1);
    expect(view.stage.anchors).toHaveLength(3);
  });

  it("称呼按观察者渲染：旅人只认「掌柜的」「盐贩子」", () => {
    const callNames = view.stage.actors.filter((actor) => !actor.self).map((actor) => actor.name);

    expect(callNames).toEqual(["掌柜的", "盐贩子"]);
    expect(view.names.map((name) => name.name)).toEqual(callNames);
    // 自己的引用是真名，别人的是称呼：这正是「名字就是地址」在界面上的样子。
    expect(view.stage.actors.find((actor) => actor.self)?.token).toBe("无名旅人");
  });

  it("换装只改外观，背包一件不少", () => {
    const changed = innFixtures.changed;

    expect(changed.viewer.appearance).not.toBe(view.viewer.appearance);
    expect(changed.viewer.items).toEqual(view.viewer.items);
    expect(changed.viewer.items).toHaveLength(4);
    expect(changed.game.version).toBeGreaterThan(view.game.version);
  });

  it("记录里三种说话都在，耳语只有目标收得到", () => {
    const kinds = innHistory.active.map((entry) => entry.kind);

    expect(kinds).toContain("say");
    expect(kinds).toContain("whisper");
    expect(kinds).toContain("announce");
    const whispers = innHistory.active.filter((entry) => entry.kind === "whisper");
    expect(whispers.length).toBeGreaterThan(0);
    expect(whispers.every((entry) => entry.visibility === "private")).toBe(true);
  });
});
