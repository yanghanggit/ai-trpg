import { describe, expect, it } from "vitest";
import { gameViewFixtures } from "../../../test/gameViews";
import { knownMapOf, layoutKnownMap } from "./mapView";

/** 一个没有出口、只走过一座别处的投影：用来验「走过的舞台」那条读法。 */
function visitedOnly() {
  const base = gameViewFixtures.active;
  return {
    ...base,
    stage: { ...base.stage, exits: [], sealedExits: [] },
    visitedStages: [{ stageId: "st9", name: "旧塔", headcount: 0 }],
  };
}

describe("knownMapOf", () => {
  it("当前舞台 + 出口 + 走过的舞台；已经画在出口上的不重复", () => {
    const map = knownMapOf(gameViewFixtures.active);

    expect(map.currentId).toBe("st1");
    expect(map.nodes.map((node) => [node.id, node.kind])).toEqual([
      ["st1", "current"],
      ["st2", "exit"],
      ["st3", "exit"],
    ]);
    // 走过的 st1 是此刻，st2 已经在出口上：两张表只留一份。
    expect(map.nodes.filter((node) => node.id === "st2")).toHaveLength(1);
    // 人数随节点一起给：走过的地方引擎按观察者的感知数好，没去过的就空着。
    expect(map.nodes.map((node) => node.headcount)).toEqual([2, 0, null]);
    // 边只从当前舞台出发，不替走过的舞台之间猜路。
    expect(map.edges).toEqual([
      { from: "st1", to: "st2", passage: "open" },
      { from: "st1", to: "st3", passage: "open" },
    ]);
  });

  it("封着的出口是「封着」，不是「出口」", () => {
    const map = knownMapOf(gameViewFixtures.sealed);

    expect(map.nodes.find((node) => node.id === "st1")?.kind).toBe("sealed");
    expect(map.edges).toEqual([{ from: "st3", to: "st1", passage: "sealed" }]);
  });

  it("走过的舞台只有名字、没有边：没有数据就不画路", () => {
    const map = knownMapOf(visitedOnly());

    expect(map.nodes).toEqual([
      { id: "st1", name: "鸦葬岗", kind: "current", ref: null, headcount: 2 },
      { id: "st9", name: "旧塔", kind: "visited", ref: null, headcount: 0 },
    ]);
    expect(map.edges).toEqual([]);
  });
});

describe("layoutKnownMap", () => {
  it("当前舞台在原点，出口在右、走过的在左", () => {
    const map = {
      currentId: "st1",
      nodes: [
        { id: "st1", name: "此刻", kind: "current" as const, ref: null, headcount: 2 },
        { id: "st2", name: "东门", kind: "exit" as const, ref: "#2", headcount: 0 },
        { id: "st3", name: "封路", kind: "sealed" as const, ref: null, headcount: null },
        { id: "st9", name: "旧塔", kind: "visited" as const, ref: null, headcount: 1 },
      ],
      edges: [],
    };
    const positions = layoutKnownMap(map);

    expect(positions.get("st1")).toEqual({ x: 0, y: 0 });
    expect(positions.get("st2")?.x).toBeGreaterThan(0);
    expect(positions.get("st3")?.x).toBeGreaterThan(0);
    expect(positions.get("st9")?.x).toBeLessThan(0);
    // 同一份输入永远算出同一张图。
    expect(layoutKnownMap(map)).toEqual(positions);
    // 每个节点都有坐标，画布不会漏摆。
    expect(positions.size).toBe(map.nodes.length);
  });
});
