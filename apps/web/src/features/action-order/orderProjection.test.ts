import { describe, expect, it } from "vitest";
import { gameOrders } from "../../mock/fixtures/game";
import { gameViewFixtures } from "../../test/gameViews";
import { trueNamesIn } from "../games/useStageRoster";
import { projectOrder } from "./orderProjection";
import type { ActionOrder } from "./useActionOrder";

const baseOrder = (): ActionOrder => {
  const order = gameOrders["dark-fantasy:crow-grave"]?.graveyard;
  if (order === undefined || order === null) {
    throw new Error("fixture 里没有鸦葬岗的顺位");
  }
  return order;
};

/** 一条直线：我、同伴，再加一个不在本舞台的人。 */
function lineWithElsewhere(): ActionOrder {
  const order = baseOrder();
  const last = order.slots[1];
  if (last === undefined) {
    throw new Error("fixture 里的槽位不够");
  }
  return {
    ...order,
    slots: [
      ...order.slots,
      { ...last, actorId: "x9", actorName: "守夜人", acted: false, empty: false },
    ],
  };
}

/** 两条车道：本舞台一条，守夜塔一条。 */
function lanesWithElsewhere(): ActionOrder {
  const order = baseOrder();
  const [first, second] = order.slots;
  if (first === undefined || second === undefined) {
    throw new Error("fixture 里的槽位不够");
  }
  return {
    ...order,
    strategy: "lanes",
    slots: [
      { ...first, laneId: "st1" },
      { ...second, laneId: "st1" },
      {
        ...second,
        actorId: "x9",
        actorName: "守夜人",
        laneId: "st2",
        acted: false,
        empty: false,
      },
    ],
    nextActors: [
      {
        actorId: second.actorId,
        actorName: second.actorName,
        control: "agent",
        alive: true,
        laneId: "st1",
      },
      {
        actorId: "x9",
        actorName: "守夜人",
        control: "agent",
        alive: true,
        laneId: "st2",
      },
    ],
  };
}

const roster = [
  {
    id: "st1",
    name: "鸦葬岗",
    stageSeq: 2,
    actors: [
      { id: "a1", name: "拾骨人伊莱", signatureSeq: 1, concealed: false },
      { id: "a2", name: "收尸人卡尔", signatureSeq: 2, concealed: false },
    ],
  },
  {
    id: "st2",
    name: "守夜塔",
    stageSeq: 4,
    actors: [{ id: "x9", name: "守夜人", signatureSeq: 9, concealed: false }],
  },
  { id: "st3", name: "封尸窖", stageSeq: 5, actors: [] },
];

describe("projectOrder", () => {
  it("舞台上的 line 保留整条线：别处只留占位，名次仍是全场名次", () => {
    const projection = projectOrder(lineWithElsewhere(), gameViewFixtures.active, "stage");
    if (projection.strategy !== "line") {
      throw new Error("期望直线投影");
    }

    expect(
      projection.entries.map((entry) => [entry.position, entry.name, entry.placeholder]),
    ).toEqual([
      [1, "拾骨人伊莱", false],
      [2, "收尸人卡尔", false],
      [3, null, true],
    ]);
    expect(projection.hereCount).toBe(2);
    expect(projection.total).toBe(3);
  });

  it("世界里的 line 全展开；不认识的人是 ??，调试真名顶掉它", () => {
    const order = lineWithElsewhere();
    const world = projectOrder(order, gameViewFixtures.active, "world");
    if (world.strategy !== "line") {
      throw new Error("期望直线投影");
    }
    expect(world.entries.map((entry) => entry.name)).toEqual(["拾骨人伊莱", "收尸人卡尔", "??"]);

    const debug = projectOrder(order, gameViewFixtures.active, "world", trueNamesIn(roster, "st1"));
    if (debug.strategy !== "line") {
      throw new Error("期望直线投影");
    }
    expect(debug.entries[0]?.name).toBe("拾骨人伊莱");
    expect(debug.entries[2]?.name).toBe("守夜人");
  });

  it("舞台上的 lanes 只摘当前舞台这一枝", () => {
    const projection = projectOrder(lanesWithElsewhere(), gameViewFixtures.active, "stage");
    if (projection.strategy !== "lanes") {
      throw new Error("期望车道投影");
    }
    expect(projection.branches).toHaveLength(1);
    expect(projection.branches[0]?.laneId).toBe("st1");
    expect(projection.branches[0]?.entries.map((entry) => entry.name)).toEqual([
      "拾骨人伊莱",
      "收尸人卡尔",
    ]);
  });

  it("车道舞台名由舞台真名开关决定，NPC 真名不越权改舞台名", () => {
    const order = lanesWithElsewhere();
    const unknownLane = {
      ...order,
      slots: order.slots.map((slot) => (slot.laneId === "st2" ? { ...slot, laneId: "st3" } : slot)),
      nextActors: order.nextActors.map((next) =>
        next.laneId === "st2" ? { ...next, laneId: "st3" } : next,
      ),
    };
    const names = trueNamesIn(roster, "st1");
    const world = projectOrder(unknownLane, gameViewFixtures.active, "world");
    const npcDebug = projectOrder(unknownLane, gameViewFixtures.active, "world", names);
    const stageDebug = projectOrder(
      unknownLane,
      gameViewFixtures.active,
      "world",
      null,
      names?.ofStage ?? null,
    );
    if (
      world.strategy !== "lanes" ||
      npcDebug.strategy !== "lanes" ||
      stageDebug.strategy !== "lanes"
    ) {
      throw new Error("期望车道投影");
    }
    expect(world.branches[1]?.name).toBe("未探明地点#5");
    expect(npcDebug.branches[1]?.name).toBe("未探明地点#5");
    expect(stageDebug.branches[1]?.name).toBe("封尸窖");
  });

  it("世界里的 lanes 是整棵树：舞台名按已知给，调试真名也能顶", () => {
    const order = lanesWithElsewhere();
    const world = projectOrder(order, gameViewFixtures.active, "world");
    if (world.strategy !== "lanes") {
      throw new Error("期望车道投影");
    }
    expect(world.branches.map((branch) => branch.name)).toEqual(["鸦葬岗", "守夜塔"]);
    expect(world.branches[1]?.entries[0]?.name).toBe("??");

    const debug = projectOrder(order, gameViewFixtures.active, "world", trueNamesIn(roster, "st1"));
    if (debug.strategy !== "lanes") {
      throw new Error("期望车道投影");
    }
    expect(debug.branches[1]?.entries[0]?.name).toBe("守夜人");
  });
});
