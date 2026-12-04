import { describe, expect, it } from "vitest";
import type { GameGraph } from "../../features/games/useGameGraph";
import { advanceReadings } from "./advanceReadings";

type Actor = GameGraph["actors"][number];
type Slot = NonNullable<GameGraph["order"]>["slots"][number];

function actor(id: string, stageId: string): Actor {
  return { id, name: id, stageId } as Actor;
}

function slot(
  actorName: string,
  options: { acted?: boolean; empty?: boolean; control?: "agent" | "player" } = {},
): Slot {
  return {
    actorId: actorName,
    actorName,
    agility: 5,
    control: options.control ?? "agent",
    alive: true,
    acted: options.acted ?? false,
    empty: options.empty ?? false,
  } as Slot;
}

function graph(
  overrides: Partial<GameGraph> & { order?: NonNullable<GameGraph["order"]> | null } = {},
): GameGraph {
  return {
    game: { id: "g", slug: "s", name: "n", status: "active", clock: 5, version: 9 },
    world: { id: "w", name: "世界", contentKey: "k" },
    stages: [
      { id: "cellar", name: "地窖" },
      { id: "yard", name: "墓园" },
    ],
    connections: [],
    actors: [actor("鼠王", "cellar"), actor("小狗", "yard")],
    order: {
      strategy: "line",
      id: "o",
      status: "active",
      createdAt: "2026-01-02T03:04:05.000Z",
      completedAt: null,
      clock: 5,
      gameVersion: 9,
      slots: [slot("鼠王"), slot("小狗")],
      nextActor: { actorId: "鼠王", actorName: "鼠王", control: "agent", alive: true },
      worldPending: false,
      stages: [],
    },
    ...overrides,
  } as unknown as GameGraph;
}

describe("advanceReadings", () => {
  it("没有顺位：只能开一条", () => {
    const readings = advanceReadings(graph({ order: null }));
    expect(readings.hasOrder).toBe(false);
    expect(readings.rows).toEqual([]);
    expect(readings.nextStep).toBe("开一条顺位");
  });

  it("编排表按计划排，舞台跟着人走", () => {
    const base = graph();
    const order = base.order as NonNullable<GameGraph["order"]>;
    const readings = advanceReadings(
      graph({
        order: {
          ...order,
          slots: [slot("鼠王", { acted: true }), slot("小狗")],
          nextActor: { actorId: "小狗", actorName: "小狗", control: "agent", alive: true },
        },
      }),
    );
    expect(readings.rows.map((row) => [row.position, row.actorName, row.stageName])).toEqual([
      [1, "鼠王", "地窖"],
      [2, "小狗", "墓园"],
    ]);
    expect(readings.rows[0]?.acted).toBe(true);
    expect(readings.rows[1]?.acted).toBe(false);
    expect(readings.rows[1]?.isNext).toBe(true);
    expect(readings.nextStep).toContain("NPC 小狗");
    expect(readings.nextStep).toContain("墓园");
  });

  it("world 的读数来自投影：每个槽位都走过就欠一次收尾", () => {
    const base = graph();
    const order = base.order as NonNullable<GameGraph["order"]>;
    const pending = advanceReadings(
      graph({
        order: {
          ...order,
          slots: [slot("鼠王", { acted: true }), slot("小狗", { acted: true })],
          nextActor: null,
          worldPending: true,
        },
      }),
    );
    expect(pending.allActed).toBe(true);
    expect(pending.worldPushed).toBe(false);
    expect(pending.closed).toBe(true);
    expect(pending.nextStep).toContain("world 收尾回合");

    const closed = advanceReadings(
      graph({
        order: {
          ...order,
          slots: [slot("鼠王", { acted: true }), slot("小狗", { acted: true })],
          nextActor: null,
          status: "completed",
        },
      }),
    );
    expect(closed.worldPushed).toBe(true);
    expect(closed.blocked).toBeUndefined();
  });

  it("轮到玩家席位时停手，并说清楚为什么", () => {
    const base = graph();
    const order = base.order as NonNullable<GameGraph["order"]>;
    const readings = advanceReadings(
      graph({
        order: {
          ...order,
          nextActor: { actorId: "小狗", actorName: "小狗", control: "player", alive: true },
        },
      }),
    );
    expect(readings.blocked).toContain("玩家席位");
    expect(readings.nextStep).toBe("停在玩家席位");
  });

  it("计划上没人了：下一步是收工", () => {
    const base = graph();
    const order = base.order as NonNullable<GameGraph["order"]>;
    const readings = advanceReadings(graph({ order: { ...order, nextActor: null } }));
    expect(readings.blocked).toBeUndefined();
    expect(readings.nextStep).toContain("收工");
  });

  it("空过在表上标出来，不混成「动过」", () => {
    const base = graph();
    const order = base.order as NonNullable<GameGraph["order"]>;
    const readings = advanceReadings(
      graph({
        order: { ...order, slots: [slot("鼠王", { acted: true, empty: true }), slot("小狗")] },
      }),
    );
    expect(readings.rows[0]?.acted).toBe(true);
    expect(readings.rows[0]?.empty).toBe(true);
  });

  it("轮到死者：下一句写的是空回合，不是跳过", () => {
    const base = graph();
    const order = base.order as NonNullable<GameGraph["order"]>;
    const dead = { ...slot("鼠王"), alive: false };
    const readings = advanceReadings(
      graph({
        order: {
          ...order,
          slots: [dead, slot("小狗")],
          nextActor: { actorId: "鼠王", actorName: "鼠王", control: "agent", alive: false },
        },
      }),
    );
    expect(readings.nextStep).toContain("空回合");
  });
});
