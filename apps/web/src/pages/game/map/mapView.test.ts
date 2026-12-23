import { describe, expect, it } from "vitest";
import { innFixtures } from "../../../mock/fixtures/brokenBridgeInn";
import { gameViewFixtures } from "../../../test/gameViews";
import { edgePairsOf, type KnownMap, knownMapOf, layoutKnownMap } from "./mapView";

/** 一个没有出口、只走过一座别处的投影：用来看「已知世界就是全部」那条读法。 */
function visitedOnly() {
  const base = gameViewFixtures.active;
  return {
    ...base,
    stage: { ...base.stage, exits: [], sealedExits: [] },
    knownWorld: {
      places: [
        {
          stageId: "st9",
          name: "旧塔",
          stageSeq: 9,
          displayLabel: "旧塔",
          headcount: 0,
          visited: true,
        },
      ],
      passages: [],
    },
  };
}

describe("edgePairsOf", () => {
  it("一对舞台画一条线：两头都通、一头封着、只见过一头、两头都封，各是一种", () => {
    expect(
      edgePairsOf([
        { from: "a", to: "b", passage: "open" },
        { from: "b", to: "a", passage: "open" },
        { from: "c", to: "d", passage: "open" },
        { from: "d", to: "c", passage: "sealed" },
        { from: "e", to: "f", passage: "open" },
        { from: "g", to: "h", passage: "sealed" },
      ]),
    ).toEqual([
      { a: "a", b: "b", state: "both" },
      { a: "c", b: "d", state: "oneway", passable: "a" },
      // 那头的门还没见过：是「只看见这一头」，不是单向。
      { a: "e", b: "f", state: "partial" },
      { a: "g", b: "h", state: "sealed" },
    ]);
  });

  it("方向照 id 排：同一个方向的通路，谁写在前面不影响结论", () => {
    expect(edgePairsOf([{ from: "d", to: "c", passage: "sealed" }])).toEqual([
      { a: "c", b: "d", state: "sealed" },
    ]);
  });
});

describe("knownMapOf", () => {
  it("已知世界就是地图：去过的地方 + 门后头，路按实有的边画", () => {
    const map = knownMapOf(gameViewFixtures.active);

    expect(map.currentId).toBe("st1");
    expect(map.nodes.map((node) => [node.id, node.kind, node.name, node.stageSeq])).toEqual([
      ["st1", "current", "鸦葬岗", 2],
      ["st2", "visited", "守夜塔", 4],
      ["st3", "unknown", null, 5],
    ]);
    // 与此刻之间的关系单独给一条：浮窗里那句「通行」用它。
    // 与此刻之间的那条路单独给一份：浮窗里那句「与此刻」用它。
    expect(map.nodes.map((node) => node.link?.state)).toEqual([undefined, "both", "partial"]);
    expect(map.edges).toEqual([
      { a: "st1", b: "st2", state: "both" },
      { a: "st1", b: "st3", state: "partial" },
    ]);
  });

  it("封着的路也是路：照样画，只是过不去", () => {
    const map = knownMapOf(gameViewFixtures.sealed);

    // 收束这一屏里鸦葬岗还通着另一扇门，封着的是封尸窖那一头。
    expect(map.edges).toEqual([
      { a: "st1", b: "st2", state: "partial" },
      { a: "st1", b: "st3", state: "sealed" },
    ]);
    expect(map.nodes.find((node) => node.id === "st3")?.kind).toBe("current");
  });

  it("已知世界没有边就只剩自己：不替世界猜路", () => {
    const map = knownMapOf(visitedOnly());

    expect(map.nodes).toEqual([
      {
        id: "st9",
        name: "旧塔",
        kind: "visited",
        stageSeq: 9,
        displayLabel: "旧塔",
        headcount: 0,
        link: null,
        visitIndex: 0,
      },
    ]);
    expect(map.edges).toEqual([]);
  });
});

describe("layoutKnownMap", () => {
  /** 用断桥客栈同一局的三屏比位置：换屋子靠的是这里不动。 */
  const screens = [
    ["开局的炉厅", knownMapOf(innFixtures.active)],
    ["推门进了灶房", knownMapOf(innFixtures.kitchen)],
    ["走进后院", knownMapOf(innFixtures.yard)],
  ] as const;

  const at = (map: KnownMap, id: string) => layoutKnownMap(map).get(id);

  it("去过的地方按到访序号落位：换屋子时同一个地方还在同一个点", () => {
    // 炉厅是三屏里都去过的那一间，位置必须一模一样。
    const spots = screens.map(([, map]) => at(map, "st1"));
    expect(spots[1]).toEqual(spots[0]);
    expect(spots[2]).toEqual(spots[0]);
    // 后院只在第三屏去过，落在它自己的序号上，不压在别人身上。
    expect(at(screens[2][1], "st3")).not.toEqual(at(screens[2][1], "st1"));
  });

  it("没去过的地方挂在「此刻」旁边：那是它眼下唯一的意思", () => {
    const kitchen = screens[1][1];
    const positions = layoutKnownMap(kitchen);
    const here = positions.get("st2");
    const unknown = positions.get("st3");
    if (here === undefined || unknown === undefined) {
      throw new Error("灶房这一屏应当有一处还没去过的门后");
    }
    // 单扇门后头：正右方，半径固定。
    expect(unknown.x - here.x).toBeGreaterThan(0);
    expect(unknown.y).toBe(here.y);
  });

  it("同一份输入永远算出同一张图，每个节点都摆上", () => {
    const map = screens[2][1];
    const positions = layoutKnownMap(map);

    expect(layoutKnownMap(map)).toEqual(positions);
    expect(positions.size).toBe(map.nodes.length);
  });
});
