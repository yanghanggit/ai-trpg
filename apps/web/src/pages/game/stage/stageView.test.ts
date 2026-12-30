import { describe, expect, it } from "vitest";
import { gameViewFixtures } from "../../../test/gameViews";
import {
  CAPSULE_RADIUS,
  CAPSULE_SIZE,
  fitPan,
  gateGroupHeight,
  gateGroupWidth,
  layoutStage,
  passageSlotAt,
  passageUnder,
  STAGE_CARD_SIZE,
  worldPointAt,
  zoneBoardWidth,
  zoneGroupHeight,
  zoneGroupWidth,
} from "./stageView";

/**
 * 画布排布与「松手盖住了哪扇门」：都是纯函数，所以能按坐标钉死。
 *
 * 门在桌沿、屋里的区域在舞台左侧、人在右边一列——这一条被下面几条一起盯住。
 */
describe("fitPan", () => {
  const viewport = { width: 1000, height: 600 };

  it("量不到视口（首帧、测试环境）就不挪", () => {
    expect(fitPan({ x: -300, y: 0, width: 1200, height: 400 }, { width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("装得下就不挪：舞台胶囊还留在画布中心", () => {
    expect(fitPan({ x: 0, y: 0, width: 600, height: 400 }, viewport)).toEqual({ x: 0, y: 0 });
  });

  it("顶出去才推，推到贴住那条边为止", () => {
    // 中心 -200、宽 700：左沿 -550，画布半宽 500，还要留 24 的缝。
    const pan = fitPan({ x: -200, y: 0, width: 700, height: 400 }, viewport);
    expect(pan.x).toBe(74);
    expect(-550 + pan.x).toBe(-476);
  });

  it("比画布还大就整体居中：两头各裁一点", () => {
    expect(fitPan({ x: -300, y: 0, width: 1600, height: 400 }, viewport)).toEqual({
      x: 300,
      y: 0,
    });
  });

  it("纵向同理：上下也各留一条缝", () => {
    // 中心 -100、高 400：上沿 -300，画布半高 300，留 24 的缝。
    expect(fitPan({ x: 0, y: -100, width: 600, height: 400 }, viewport).y).toBe(24);
  });
});

describe("stageView", () => {
  const stage = gameViewFixtures.active.stage;
  const layout = layoutStage(stage);

  it("屏幕上的落点换成世界坐标：世界原点在画布中心，再减平移", () => {
    const frame = { left: 100, top: 40, width: 800, height: 600 };
    // 画布中心是 (500, 340)：落在这儿就是原点。
    expect(worldPointAt(frame, { x: 0, y: 0 }, { x: 500, y: 340 })).toEqual({ x: 0, y: 0 });
    // 视口平移算在内：内容整体右移 60，落点也跟着回到同一处世界坐标。
    expect(worldPointAt(frame, { x: -60, y: 20 }, { x: 500, y: 340 })).toEqual({ x: 60, y: -20 });
    expect(worldPointAt(frame, { x: 0, y: 0 }, { x: 540, y: 300 })).toEqual({ x: 40, y: -40 });
  });

  it("通路板按序号分在桌心上下两带，屋里的区域在左侧上下排成一列：组不重叠", () => {
    const top = layout.gates.get("tower-door");
    const bottom = layout.gates.get("wall-gap");
    const pole = layout.zones.get("pole");
    const pit = layout.zones.get("pit");
    if (top === undefined || bottom === undefined || pole === undefined || pit === undefined) {
      throw new Error("fixture 里缺通路或区域");
    }

    // 两个通路：一个在桌心上方，一个在下方，各自水平居中于桌心轴线。
    expect(top.y).toBeLessThan(0);
    expect(bottom.y).toBeGreaterThan(0);
    expect(top.x).toBeCloseTo(0, 5);
    expect(bottom.x).toBeCloseTo(0, 5);
    expect(pole.x).toBeLessThan(-200);
    // 区域上下排列：x 一样，y 往下走；两组不叠。
    expect(pit.x).toBe(pole.x);
    expect(pit.y).toBeGreaterThan(pole.y);
    expect(pit.y - pole.y).toBeGreaterThanOrEqual((zoneGroupHeight(1) + zoneGroupHeight(0)) / 2);
    // 最宽那组的右沿停在通路板左侧，不压到通路板。
    const leftBoard = Math.min(
      ...["tower-door", "wall-gap"].map((key) => {
        const point = layout.gates.get(key);
        return (point?.x ?? 0) - zoneGroupWidth(0) / 2;
      }),
    );
    const groupRight = pole.x + zoneGroupWidth(1) / 2;
    expect(groupRight).toBeLessThan(leftBoard);
    // 停在桌心那一圈空地之外。
    expect(groupRight).toBeLessThanOrEqual(-(CAPSULE_SIZE.width / 2 + CAPSULE_RADIUS));
  });

  it("道具卡位单行排开：件数越多板越宽，整列往左让", () => {
    const one = zoneBoardWidth(1);
    const two = zoneBoardWidth(2);
    const three = zoneBoardWidth(3);

    expect(two).toBeGreaterThan(one);
    expect(three - two).toBeCloseTo(two - one, 5);
    expect(zoneGroupWidth(2) - zoneGroupWidth(1)).toBeCloseTo(two - one, 5);
    // 空板按一个空卡位算；多一件只长一格。
    expect(zoneBoardWidth(0)).toBeLessThan(one);

    // 同一只区域多一件：板变宽，整列左移；组中心 x 仍与同列其它区域一致。
    const pole = stage.zones.find((zone) => zone.key === "pole");
    if (pole === undefined || pole.items[0] === undefined) {
      throw new Error("fixture 里缺最高的木杆");
    }
    const wider = layoutStage({
      ...stage,
      zones: stage.zones.map((zone) =>
        zone.key === "pole"
          ? ({
              ...zone,
              items: [...pole.items, { ...pole.items[0], name: "第二件" }],
            } as (typeof stage.zones)[number])
          : zone,
      ),
    });
    const before = layout.zones.get("pole");
    const after = wider.zones.get("pole");
    if (before === undefined || after === undefined) {
      throw new Error("fixture 里缺最高的木杆");
    }
    expect(after.x).toBeLessThan(before.x);
    expect(wider.zones.get("pit")?.x).toBe(after.x);
  });

  it("通路板宽随挂载道具件数长；默认槽在板内第一格", () => {
    const one = gateGroupWidth(0);
    const two = gateGroupWidth(1);
    expect(two).toBeGreaterThan(one);
    // 板变宽时整列（上下带）横排向外让：两块板仍不叠。
    const pole = stage.gates.find((gate) => gate.key === "tower-door");
    if (pole === undefined) {
      throw new Error("fixture 里缺塔门");
    }
    const crowded = {
      ...stage,
      gates: stage.gates.map((gate) =>
        gate.key === "tower-door"
          ? {
              ...gate,
              items: [
                ...gate.items,
                { ...gate.items[0], kind: "material", itemSeq: 99, name: "第二件" },
              ],
            }
          : gate,
      ),
    } as typeof stage;
    const wide = layoutStage(crowded);
    const boxes = boxesOf(crowded, wide);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const left = boxes[i];
        const right = boxes[j];
        if (left !== undefined && right !== undefined) {
          expect(overlaps(left, right)).toBe(false);
        }
      }
    }
  });

  /** 画布上所有盒子的中心与尺寸：胶囊、通路板、屋里的一组、角色卡。 */
  function boxesOf(
    target: typeof stage,
    at: ReturnType<typeof layoutStage>,
  ): { name: string; x: number; y: number; width: number; height: number }[] {
    const list: { name: string; x: number; y: number; width: number; height: number }[] = [
      { name: "舞台胶囊", x: 0, y: 0, width: CAPSULE_SIZE.width, height: CAPSULE_SIZE.height },
    ];
    for (const gate of target.gates) {
      const point = at.gates.get(gate.key);
      if (point === undefined) {
        continue;
      }
      const items = gate.items.filter((item) => item.kind !== "scenery").length;
      list.push({
        name: gate.name,
        x: point.x,
        y: point.y,
        width: gateGroupWidth(items),
        height: gateGroupHeight(items),
      });
    }
    for (const zone of target.zones) {
      const point = at.zones.get(zone.key);
      if (point === undefined) {
        continue;
      }
      list.push({
        name: zone.name,
        x: point.x,
        y: point.y,
        width: zoneGroupWidth(zone.items.filter((item) => item.kind !== "scenery").length),
        height: zoneGroupHeight(zone.items.filter((item) => item.kind !== "scenery").length),
      });
    }
    for (const actor of target.actors) {
      const point = at.actors.get(actor.actorId);
      if (point === undefined) {
        continue;
      }
      list.push({
        name: `角色 ${actor.actorId}`,
        x: point.x,
        y: point.y,
        ...STAGE_CARD_SIZE,
      });
    }
    return list;
  }

  /** 两个盒子相交：各自按中心与半宽半高算。 */
  function overlaps(
    one: { x: number; y: number; width: number; height: number },
    other: { x: number; y: number; width: number; height: number },
  ): boolean {
    return (
      Math.abs(one.x - other.x) < (one.width + other.width) / 2 &&
      Math.abs(one.y - other.y) < (one.height + other.height) / 2
    );
  }

  it("两侧的列在桌心那一圈空地之外", () => {
    const boxes = boxesOf(stage, layout);
    for (const box of boxes) {
      if (box.name === "舞台胶囊" || stage.gates.some((gate) => gate.name === box.name)) {
        continue;
      }
      // 横向、纵向各算一次「离胶囊的框还有多远」，至少有一头已经出了这一圈。
      const outX = Math.abs(box.x) - box.width / 2 - CAPSULE_SIZE.width / 2;
      const outY = Math.abs(box.y) - box.height / 2 - CAPSULE_SIZE.height / 2;
      expect(Math.max(outX, outY)).toBeGreaterThanOrEqual(CAPSULE_RADIUS - 0.5);
    }
  });

  it("画布上任意两个盒子都不相交", () => {
    const boxes = boxesOf(stage, layout);
    const collisions: string[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const one = boxes[i];
        const other = boxes[j];
        if (one !== undefined && other !== undefined && overlaps(one, other)) {
          collisions.push(`${one.name} × ${other.name}`);
        }
      }
    }
    expect(collisions).toEqual([]);
  });

  it("板再宽也只是把那一列往外推，仍然不压着别人", () => {
    const pole = stage.zones.find((zone) => zone.key === "pole");
    if (pole === undefined || pole.items[0] === undefined) {
      throw new Error("fixture 里缺最高的木杆");
    }
    const crowded = {
      ...stage,
      zones: stage.zones.map((zone) =>
        zone.key === "pole"
          ? {
              ...zone,
              items: [
                ...pole.items,
                { ...pole.items[0], name: "第二件" },
                { ...pole.items[0], name: "第三件" },
                { ...pole.items[0], name: "第四件" },
              ],
            }
          : zone,
      ),
    } as typeof stage;

    const wide = layoutStage(crowded);
    const boxes = boxesOf(crowded, wide);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const one = boxes[i];
        const other = boxes[j];
        if (one !== undefined && other !== undefined) {
          expect(overlaps(one, other)).toBe(false);
        }
      }
    }
  });

  it("落点落在默认槽上才算：只认通着的槽，封着的不算", () => {
    const slot = layout.gateSlots.get("tower-door");
    const sealedSlot = layout.gateSlots.get("wall-gap");
    if (slot === undefined || sealedSlot === undefined) {
      throw new Error("fixture 里缺门");
    }

    expect(passageUnder(slot, stage.gates, layout)).toMatchObject({
      gateKey: "tower-door",
      gateName: "塔门",
      stageId: "st2",
      name: "守夜塔",
    });
    // 封着的槽不算。
    expect(passageUnder(sealedSlot, stage.gates, layout)).toBeNull();
    // 空地不算。
    expect(passageUnder({ x: slot.x + 400, y: slot.y }, stage.gates, layout)).toBeNull();
  });

  it("嵌进去的位置就是默认槽心，仍在命中框里", () => {
    const slot = layout.gateSlots.get("tower-door");
    const dock = passageSlotAt(layout, "tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里缺门");
    }

    expect(dock).toEqual(slot);
    // 槽心仍在命中框内。
    expect(passageUnder(dock, stage.gates, layout)).toMatchObject({ gateKey: "tower-door" });
    // 默认槽在板内第一格，与整组中心不重合；这一组在桌心上方。
    const group = layout.gates.get("tower-door");
    if (group === undefined) {
      throw new Error("fixture 里缺门");
    }
    expect(slot).not.toEqual(group);
    expect(dock.y + STAGE_CARD_SIZE.height / 2).toBeLessThan(0);
  });
});
