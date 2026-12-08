import { describe, expect, it } from "vitest";
import { gameViewFixtures } from "../../../test/gameViews";
import { anchorItemAt, doorUnder, layoutStage, STAGE_CARD_SIZE, stackAt } from "./stageView";

/**
 * 画布排布与「松手盖住了哪扇门」：都是纯函数，所以能按坐标钉死。
 *
 * 门在桌沿、屋里的锚点在左边一列、人在右边一列——这一条被下面几条一起盯住。
 */
describe("stageView", () => {
  const stage = gameViewFixtures.active.stage;
  const layout = layoutStage(stage);

  it("通到别处去的门排在桌沿上方，屋里的交互点排在桌心下面一排", () => {
    const door = layout.anchors.get("tower-door");
    const room = layout.anchors.get("pole");
    if (door === undefined || room === undefined) {
      throw new Error("fixture 里缺门或锚点");
    }

    // 门是一排，横着铺在桌沿上方；交互点是桌心左边另一排，与舞台同一条水平线。
    expect(door.y).toBeLessThan(0);
    expect(layout.anchors.get("wall-gap")?.y).toBe(door.y);
    expect(room.y).toBe(0);
    expect(room.x).toBeLessThan(-200);
    // 同一排：y 一样，靠 x 分开、向右铺开。
    const pit = layout.anchors.get("pit");
    if (pit === undefined) {
      throw new Error("fixture 里缺第二个交互点");
    }
    expect(pit.y).toBe(room.y);
    expect(pit.x).toBeGreaterThan(room.x);
  });

  it("锚点上有东西时，写着它的那张牌压在交互点卡上：只往下错开一条", () => {
    const card = layout.anchors.get("pole");
    const item = anchorItemAt(layout, "pole");
    if (card === undefined) {
      throw new Error("fixture 里缺最高的木杆");
    }

    // 露出的正是「交互点 / 最高的木杆」两行，所以错开的距离比门卡那一条短。
    const drop = item.y - card.y;
    expect(drop).toBeGreaterThan(0);
    expect(drop).toBeLessThan(STAGE_CARD_SIZE.height / 2);
    // 横着让一点：底下那张卡的左沿露一条边，才看得出是两张牌。
    expect(item.x - card.x).toBeGreaterThan(0);
    // 横排的间距按卡宽留：压出来的牌只往下走，横向不会碰到隔壁那张。
    const pit = layout.anchors.get("pit");
    if (pit === undefined) {
      throw new Error("fixture 里缺第二个交互点");
    }
    expect(pit.x - card.x).toBeGreaterThan(STAGE_CARD_SIZE.width);
  });

  it("落点盖住门才算：只认通着的门，封着的不算", () => {
    const door = layout.anchors.get("tower-door");
    const sealed = layout.anchors.get("wall-gap");
    if (door === undefined || sealed === undefined) {
      throw new Error("fixture 里缺门");
    }

    expect(doorUnder(door, stage.anchors, layout)).toMatchObject({
      anchorKey: "tower-door",
      label: "塔门",
      stageId: "st2",
      name: "守夜塔",
    });
    // 封着那扇：过不去，攒了也是白攒。
    expect(doorUnder(sealed, stage.anchors, layout)).toBeNull();
    // 空地上松手：哪扇门都没盖住。
    expect(doorUnder({ x: door.x + 400, y: door.y }, stage.anchors, layout)).toBeNull();
  });

  it("压在门上：两张卡同宽同位，只错开上面那一条", () => {
    const door = layout.anchors.get("tower-door");
    const stack = stackAt(layout, "tower-door");
    if (door === undefined) {
      throw new Error("fixture 里缺门");
    }

    // 竖着错开一条：露出来的正是门卡自己写的那三行读数（哪扇门、通向哪、通不通）。
    expect(stack.y - door.y).toBeGreaterThan(0);
    expect(stack.y - door.y).toBeLessThan(STAGE_CARD_SIZE.height / 2);
    // 横着再挪一点点：底下那张卡的左沿露一条边，才看得出是两张牌。
    expect(stack.x - door.x).toBeGreaterThan(0);
    expect(stack.x - door.x).toBeLessThan(20);
    // 叠着的位置仍算盖住这扇门：抓着它稍微挪一下再松手，计划不该被抖掉。
    expect(doorUnder(stack, stage.anchors, layout)).toMatchObject({ anchorKey: "tower-door" });
    // 整叠仍在桌沿那一条带里，压不到桌心那颗珠子。
    expect(-stack.y).toBeGreaterThan(STAGE_CARD_SIZE.height);
  });
});
