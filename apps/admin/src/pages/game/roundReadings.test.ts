import { describe, expect, it } from "vitest";
import type { GameGraph } from "../../features/games/useGameGraph";
import { roundReadings } from "./roundReadings";

type Actor = GameGraph["actors"][number];
type Slot = NonNullable<GameGraph["round"]>["slots"][number];

function actor(id: string, stageId: string): Actor {
  return { id, name: id, stageId } as Actor;
}

function slot(
  actorName: string,
  options: {
    acted?: boolean;
    empty?: boolean;
    control?: "agent" | "player";
    laneId?: string | null;
  } = {},
): Slot {
  return {
    actorId: actorName,
    actorName,
    agility: 5,
    laneId: options.laneId ?? null,
    control: options.control ?? "agent",
    alive: true,
    acted: options.acted ?? false,
    empty: options.empty ?? false,
  } as Slot;
}

function graph(
  overrides: Partial<GameGraph> & { round?: NonNullable<GameGraph["round"]> | null } = {},
): GameGraph {
  return {
    game: {
      id: "g",
      slug: "s",
      name: "n",
      status: "active",
      turnClock: 5,
      roundClock: 2,
      version: 9,
    },
    world: { id: "w", name: "世界", key: "k" },
    passages: [],
    stages: [
      { id: "cellar", name: "地窖" },
      { id: "yard", name: "墓园" },
    ],
    connections: [],
    actors: [actor("鼠王", "cellar"), actor("小狗", "yard")],
    round: {
      layout: "line",
      id: "o",
      status: "active",
      createdAt: "2026-01-02T03:04:05.000Z",
      completedAt: null,
      turnClock: 5,
      roundClock: 2,
      gameVersion: 9,
      slots: [slot("鼠王"), slot("小狗")],
      nextActors: [
        { actorId: "鼠王", actorName: "鼠王", control: "agent", alive: true, laneId: null },
      ],
      worldTurnPending: false,
      stageTurns: [],
    },
    ...overrides,
  } as unknown as GameGraph;
}

describe("roundReadings", () => {
  it("没有行动轮：说清楚这里只观察", () => {
    const readings = roundReadings(graph({ round: null }));
    expect(readings.hasRound).toBe(false);
    expect(readings.rows).toEqual([]);
    expect(readings.state).toBe("没有进行中的行动轮");
    expect(readings.layout).toBeUndefined();
  });

  it("编排表按快照排，舞台跟着人走", () => {
    const base = graph();
    const round = base.round as NonNullable<GameGraph["round"]>;
    const readings = roundReadings(
      graph({
        round: {
          ...round,
          slots: [slot("鼠王", { acted: true }), slot("小狗")],
          nextActors: [
            { actorId: "小狗", actorName: "小狗", control: "agent", alive: true, laneId: null },
          ],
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
    expect(readings.layout).toBe("line");
    expect(readings.state).toContain("agent 小狗");
    expect(readings.state).toContain("墓园");
  });

  it("world 的读数来自投影：每个槽位都走过就欠一次收轮", () => {
    const base = graph();
    const round = base.round as NonNullable<GameGraph["round"]>;
    const pending = roundReadings(
      graph({
        round: {
          ...round,
          slots: [slot("鼠王", { acted: true }), slot("小狗", { acted: true })],
          nextActors: [],
          worldTurnPending: true,
        },
      }),
    );
    expect(pending.allActed).toBe(true);
    expect(pending.worldPushed).toBe(false);
    expect(pending.state).toContain("world 占位回合");

    const closed = roundReadings(
      graph({
        round: {
          ...round,
          slots: [slot("鼠王", { acted: true }), slot("小狗", { acted: true })],
          nextActors: [],
          status: "completed",
        },
      }),
    );
    expect(closed.worldPushed).toBe(true);
    expect(closed.blocked).toBeUndefined();
    expect(closed.state).toContain("已收轮");
  });

  it("轮到玩家控制的角色时停手，并说清楚为什么", () => {
    const base = graph();
    const round = base.round as NonNullable<GameGraph["round"]>;
    const readings = roundReadings(
      graph({
        round: {
          ...round,
          nextActors: [
            { actorId: "小狗", actorName: "小狗", control: "player", alive: true, laneId: null },
          ],
        },
      }),
    );
    expect(readings.blocked).toContain("玩家控制的角色");
    expect(readings.state).toContain("等 小狗 自己动手");
  });

  it("名单上没人了：这一轮只剩收轮", () => {
    const base = graph();
    const round = base.round as NonNullable<GameGraph["round"]>;
    const readings = roundReadings(graph({ round: { ...round, nextActors: [] } }));
    expect(readings.blocked).toBeUndefined();
    expect(readings.state).toContain("收轮");
  });

  it("空过在表上标出来，不混成「动过」", () => {
    const base = graph();
    const round = base.round as NonNullable<GameGraph["round"]>;
    const readings = roundReadings(
      graph({
        round: { ...round, slots: [slot("鼠王", { acted: true, empty: true }), slot("小狗")] },
      }),
    );
    expect(readings.rows[0]?.acted).toBe(true);
    expect(readings.rows[0]?.empty).toBe(true);
  });

  it("分车道：行按车道分段，名单上每条车道各标一个，状态把两条车道都写出来", () => {
    const base = graph();
    const round = base.round as NonNullable<GameGraph["round"]>;
    const lanes = ["鼠王", "小狗"].map((name, index) => ({
      actorId: name,
      actorName: name,
      control: "agent" as const,
      alive: true,
      laneId: index === 0 ? "cellar" : "yard",
    }));
    const readings = roundReadings(
      graph({
        round: {
          ...round,
          layout: "lanes",
          slots: [
            slot("鼠王", { laneId: "cellar" }),
            slot("爬行者", { laneId: "cellar" }),
            slot("小狗", { laneId: "yard" }),
          ],
          nextActors: lanes,
        },
      }),
    );

    // 每条车道各出一个：同一车道里排在后面的人不是「下一个」。
    expect(
      readings.rows.map((row) => [row.position, row.actorName, row.laneId, row.isNext]),
    ).toEqual([
      [1, "鼠王", "cellar", true],
      [2, "爬行者", "cellar", false],
      [3, "小狗", "yard", true],
    ]);
    expect(readings.layout).toBe("lanes");
    expect(readings.rows[0]?.laneName).toBe("地窖");
    expect(readings.waiting).toEqual([]);
    expect(readings.state).toContain("鼠王");
    expect(readings.state).toContain("小狗");

    // 一条车道走完：它不再出现在名单上，另一条车道照旧轮到它的人。
    const oneLeft = roundReadings(
      graph({
        round: {
          ...round,
          layout: "lanes",
          slots: [
            slot("鼠王", { laneId: "cellar" }),
            slot("小狗", { laneId: "yard", acted: true }),
          ],
          nextActors: [
            { actorId: "鼠王", actorName: "鼠王", control: "agent", alive: true, laneId: "cellar" },
          ],
        },
      }),
    );
    expect(oneLeft.rows.map((row) => row.isNext)).toEqual([true, false]);
    expect(oneLeft.state).toContain("鼠王");
    expect(oneLeft.state).not.toContain("小狗");
  });

  it("轮到死者：状态写的是空回合，不是跳过", () => {
    const base = graph();
    const round = base.round as NonNullable<GameGraph["round"]>;
    const dead = { ...slot("鼠王"), alive: false };
    const readings = roundReadings(
      graph({
        round: {
          ...round,
          slots: [dead, slot("小狗")],
          nextActors: [
            { actorId: "鼠王", actorName: "鼠王", control: "agent", alive: false, laneId: null },
          ],
        },
      }),
    );
    expect(readings.state).toContain("空回合");
  });
});
