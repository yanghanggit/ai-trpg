import { describe, expect, it } from "vitest";
import { gameViewFixtures } from "../../../test/gameViews";
import {
  anchorGroupHeight,
  anchorGroupWidth,
  anchorTrayWidth,
  layoutStage,
  passageSlotAt,
  passageUnder,
  STAGE_CARD_SIZE,
} from "./stageView";

/**
 * 画布排布与「松手盖住了哪扇门」：都是纯函数，所以能按坐标钉死。
 *
 * 门在桌沿、屋里的锚点在舞台左侧、人在右边一列——这一条被下面几条一起盯住。
 */
describe("stageView", () => {
  const stage = gameViewFixtures.active.stage;
  const layout = layoutStage(stage);

  it("屋里的锚点在舞台左侧上下排成一列：卡 x 相同，组不重叠", () => {
    const slot = layout.anchors.get("tower-door");
    const pole = layout.anchors.get("pole");
    const pit = layout.anchors.get("pit");
    if (slot === undefined || pole === undefined || pit === undefined) {
      throw new Error("fixture 里缺门或锚点");
    }

    // 门是一排，横着铺在桌沿上方；屋里的锚点是舞台左侧另一列。
    expect(slot.y).toBeLessThan(0);
    expect(layout.anchors.get("wall-gap")?.y).toBe(slot.y);
    expect(pole.x).toBeLessThan(-200);
    // 上下排列：x 一样，y 往下走；两组不叠。
    expect(pit.x).toBe(pole.x);
    expect(pit.y).toBeGreaterThan(pole.y);
    expect(pit.y - pole.y).toBeGreaterThanOrEqual(
      (anchorGroupHeight(1) + anchorGroupHeight(0)) / 2,
    );
    // 最宽那组的右沿停在卡槽列左侧，不压到卡槽。
    const leftSlot = Math.min(
      ...["tower-door", "wall-gap"].map(
        (key) => (layout.anchors.get(key)?.x ?? 0) - STAGE_CARD_SIZE.width / 2,
      ),
    );
    const groupRight = pole.x - STAGE_CARD_SIZE.width / 2 + anchorGroupWidth(1);
    expect(groupRight).toBeLessThan(leftSlot);
    expect(groupRight).toBeGreaterThan(leftSlot - 30);
  });

  it("道具单行排开：件数越多屉越宽，整列往左让", () => {
    const one = anchorTrayWidth(1);
    const two = anchorTrayWidth(2);
    const three = anchorTrayWidth(3);

    expect(two).toBeGreaterThan(one);
    expect(three - two).toBeCloseTo(two - one, 5);
    expect(anchorGroupWidth(2) - anchorGroupWidth(1)).toBeCloseTo(two - one, 5);

    // 同一只锚点多一件：屉变宽，整列左移；卡 x 仍与同列其它锚点一致。
    const pole = stage.anchors.find((anchor) => anchor.key === "pole");
    if (pole === undefined || pole.items[0] === undefined) {
      throw new Error("fixture 里缺最高的木杆");
    }
    const wider = layoutStage({
      ...stage,
      anchors: stage.anchors.map((anchor) =>
        anchor.key === "pole"
          ? ({
              ...anchor,
              items: [...pole.items, { ...pole.items[0], name: "第二件" }],
            } as (typeof stage.anchors)[number])
          : anchor,
      ),
    });
    const before = layout.anchors.get("pole");
    const after = wider.anchors.get("pole");
    if (before === undefined || after === undefined) {
      throw new Error("fixture 里缺最高的木杆");
    }
    expect(after.x).toBeLessThan(before.x);
    expect(wider.anchors.get("pit")?.x).toBe(after.x);
  });

  it("落点落在卡槽上才算：只认通着的槽，封着的不算", () => {
    const slot = layout.anchors.get("tower-door");
    const sealedSlot = layout.anchors.get("wall-gap");
    if (slot === undefined || sealedSlot === undefined) {
      throw new Error("fixture 里缺门");
    }

    expect(passageUnder(slot, stage.anchors, layout)).toMatchObject({
      anchorKey: "tower-door",
      label: "塔门",
      stageId: "st2",
      name: "守夜塔",
    });
    // 封着的槽不算。
    expect(passageUnder(sealedSlot, stage.anchors, layout)).toBeNull();
    // 空地不算。
    expect(passageUnder({ x: slot.x + 400, y: slot.y }, stage.anchors, layout)).toBeNull();
  });

  it("嵌进去的位置就是槽心，仍在命中框里", () => {
    const slot = layout.anchors.get("tower-door");
    const dock = passageSlotAt(layout, "tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里缺门");
    }

    expect(dock).toEqual(slot);
    // 槽心仍在命中框内。
    expect(passageUnder(dock, stage.anchors, layout)).toMatchObject({ anchorKey: "tower-door" });
    // 整张卡仍在桌沿那条带里，压不到桌心那颗珠子。
    expect(dock.y + STAGE_CARD_SIZE.height / 2).toBeLessThan(0);
  });
});
