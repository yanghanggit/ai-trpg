import type { ActionOrderRound } from "@ai-trpg/api-client";
import { describe, expect, it } from "vitest";
import type { ActionOrder } from "../action-order/useActionOrder";
import {
  type AdvancePort,
  advanceAfterPlayer,
  advanceOnce,
  advanceWave,
  nextActorsByStage,
  roundComplete,
  stageOfActor,
} from "./advance";
import type { TurnRequest } from "./api";
import { type TurnJob, TurnJobFailure } from "./turnJob";

function entry(actorName: string, control: "agent" | "player", turnsTaken: number, alive = true) {
  return {
    actorId: `id-${actorName}`,
    actorName,
    position: 1,
    agility: 5,
    turnsTaken,
    control,
    alive,
  };
}

/** 一个舞台的在场名单：id 由名字拼出来，测的是「按 id 定位」这件事本身。 */
function stage(name: string, actors: string[]) {
  return {
    id: `stage-${name}`,
    name,
    actors: actors.map((actor) => ({ id: `id-${actor}`, name: actor })),
  };
}

function order(
  entries: ReturnType<typeof entry>[],
  next: ReturnType<typeof entry> | null,
  gameVersion = 3,
): ActionOrder {
  return {
    id: "order-1",
    status: "active",
    createdAt: "2026-01-02T03:04:05.000Z",
    completedAt: null,
    clock: 4,
    gameVersion,
    entries,
    nextActor:
      next === null
        ? null
        : {
            position: next.position,
            actorId: next.actorId,
            actorName: next.actorName,
            control: next.control,
          },
  };
}

function round(overrides: Partial<ActionOrderRound> = {}): ActionOrderRound {
  return { index: 1, actors: [], stages: [], world: false, ...overrides };
}

type State = { order: ActionOrder | null; round: ActionOrderRound | null };

/** 一个记下所有请求、按剧本回状态的端口。 */
function makePort(script: {
  states: State[];
  stages?: ReturnType<typeof stage>[];
}): AdvancePort & { requests: TurnRequest[] } {
  const requests: TurnRequest[] = [];
  let read = 0;
  return {
    requests,
    readState: async () => {
      const value = script.states[Math.min(read, script.states.length - 1)] ?? {
        order: null,
        round: null,
      };
      read += 1;
      return value;
    },
    readStageMap: async () => script.stages ?? [],
    runTurn: async (request) => {
      requests.push(request);
      return { jobId: "job-1" } as TurnJob;
    },
  };
}

describe("stageOfActor", () => {
  it("按 actorId 找舞台；找不到就是没这个人在任何舞台上", () => {
    const stages = [stage("炉厅", ["温娜", "戈特"]), stage("后院", [])];
    expect(stageOfActor(stages, "id-戈特")?.name).toBe("炉厅");
    expect(stageOfActor(stages, "id-无名旅人")).toBeUndefined();
  });

  it("同名角色分处两个舞台：按 id 各归各家，不取第一个", () => {
    const stages = [
      { id: "s1", name: "炉厅", actors: [{ id: "a-2", name: "戈特" }] },
      { id: "s2", name: "后院", actors: [{ id: "a-1", name: "戈特" }] },
    ];
    expect(stageOfActor(stages, "a-1")?.id).toBe("s2");
    expect(stageOfActor(stages, "a-2")?.id).toBe("s1");
  });
});

describe("roundComplete", () => {
  it("活人计数齐平且不是全零才算走完", () => {
    expect(roundComplete(null)).toBe(false);
    expect(roundComplete(order([], null))).toBe(false);
    expect(roundComplete(order([entry("甲", "agent", 0)], null))).toBe(false);
    expect(roundComplete(order([entry("甲", "agent", 1)], null))).toBe(true);
    expect(roundComplete(order([entry("甲", "agent", 1), entry("乙", "agent", 0)], null))).toBe(
      false,
    );
  });

  it("死者不参与齐平判断", () => {
    expect(
      roundComplete(
        order([entry("甲", "agent", 1), { ...entry("乙", "agent", 0), alive: false }], null),
      ),
    ).toBe(true);
  });
});

describe("nextActorsByStage", () => {
  it("每个舞台只取一位，且只取全局计数最小的那些", () => {
    const entries = [
      { ...entry("甲", "agent", 0), position: 1 },
      { ...entry("乙", "agent", 0), position: 2 },
      { ...entry("丙", "agent", 0), position: 3 },
      { ...entry("丁", "agent", 1), position: 4 },
    ];
    const stages = [stage("A", ["甲", "乙"]), stage("B", ["丙"]), stage("C", ["丁"])];
    expect(nextActorsByStage(order(entries, null), stages).map((actor) => actor.actorName)).toEqual(
      ["甲", "丙"],
    );
  });

  it("找不到舞台的条目不会把全局门槛拖住", () => {
    const entries = [entry("甲", "agent", 0), entry("游离", "agent", 0)];
    const stages = [stage("A", ["甲"])];
    expect(nextActorsByStage(order(entries, null), stages).map((actor) => actor.actorName)).toEqual(
      ["甲"],
    );
  });
});

describe("advanceWave", () => {
  it("一舞台一位并发推进，全部收完再收 world", async () => {
    const a = { ...entry("甲", "agent", 0), position: 1 };
    const b = { ...entry("乙", "agent", 0), position: 2 };
    const port = makePort({
      states: [
        { order: order([a, b], null), round: round() },
        {
          order: order(
            [
              { ...a, turnsTaken: 1 },
              { ...b, turnsTaken: 1 },
            ],
            null,
          ),
          round: round(),
        },
      ],
      stages: [stage("A", ["甲"]), stage("B", ["乙"])],
    });
    port.runTurn = async (request) => {
      port.requests.push(request);
      return {
        jobId: `job-${request.kind}`,
        result: request.kind === "npc" ? { ok: true, needsStage: false } : null,
      } as TurnJob;
    };

    expect(await advanceWave(port)).toEqual({
      kind: "advanced",
      actors: ["甲", "乙"],
      steps: ["npc", "world"],
      failures: [],
      players: [],
    });
    expect(port.requests.map((request) => request.kind)).toEqual(["npc", "npc", "world"]);
  });

  it("stage 失败只让车道带伤返回，不抹掉已落账的 actor", async () => {
    const a = entry("甲", "agent", 0);
    const port = makePort({
      states: [{ order: order([a], null), round: round() }],
      stages: [stage("A", ["甲"])],
    });
    port.runTurn = async (request) => {
      port.requests.push(request);
      if (request.kind === "stage") {
        throw new TurnJobFailure("invalid_state", "舞台失败");
      }
      return { jobId: "job-npc" } as TurnJob;
    };

    expect(await advanceWave(port)).toEqual({
      kind: "advanced",
      actors: ["甲"],
      steps: ["npc"],
      failures: [{ actorName: "甲", stageName: "A", message: "舞台失败" }],
      players: [],
    });
    expect(port.requests.map((request) => request.kind)).toEqual(["npc", "stage"]);
  });

  it("玩家所在舞台阻塞，不阻止其他舞台这一波", async () => {
    const player = entry("甲", "player", 0);
    const npc = entry("乙", "agent", 0);
    const port = makePort({
      states: [
        { order: order([player, npc], null), round: round() },
        { order: order([player, { ...npc, turnsTaken: 1 }], null), round: round() },
      ],
      stages: [stage("A", ["甲"]), stage("B", ["乙"])],
    });
    port.runTurn = async (request) => {
      port.requests.push(request);
      return {
        jobId: "job-npc",
        result: request.kind === "npc" ? { ok: true, needsStage: false } : null,
      } as TurnJob;
    };

    expect(await advanceWave(port)).toEqual({
      kind: "advanced",
      actors: ["乙"],
      steps: ["npc"],
      failures: [],
      players: [{ actorName: "甲", stageName: "A" }],
    });
    expect(port.requests.map((request) => request.kind)).toEqual(["npc"]);
  });
});

describe("advanceOnce", () => {
  it("没有顺位就先要一条，不瞎推", async () => {
    const port = makePort({ states: [{ order: null, round: null }] });
    expect(await advanceOnce(port)).toEqual({ kind: "no-order" });
    expect(port.requests).toEqual([]);
  });

  it("本轮已齐平但 world 还没推：先补 world 占位，不推下一位", async () => {
    const first = entry("戈特", "agent", 1);
    const state = {
      order: order([first], first, 3),
      round: round(),
    };
    const port = makePort({ states: [state] });
    expect(await advanceOnce(port)).toEqual({ kind: "advanced", steps: ["world"] });
    expect(port.requests).toEqual([{ kind: "world", expectedVersion: 3 }]);
  });

  it("轮到玩家就停下，把决定交回界面", async () => {
    const player = entry("无名旅人", "player", 0);
    const port = makePort({ states: [{ order: order([player], player), round: round() }] });
    expect(await advanceOnce(port)).toEqual({
      kind: "player",
      actorId: "id-无名旅人",
      actorName: "无名旅人",
    });
    expect(port.requests).toEqual([]);
  });

  it("move 过之后推的是他出手那一处（A），不是到达的那一处（B）", async () => {
    const npc = entry("戈特", "agent", 0);
    const from = stage("炉厅", ["戈特"]);
    const to = stage("后院", ["戈特"]);
    const port = makePort({
      states: [
        { order: order([npc], npc), round: round() },
        { order: order([entry("戈特", "agent", 1)], null), round: round() },
      ],
    });
    // 名单在回合之前读：读到 A；回合里他走到 B，此后再读就是 B。
    let reads = 0;
    port.readStageMap = async () => {
      reads += 1;
      return reads === 1 ? [from] : [to];
    };

    expect(await advanceOnce(port)).toEqual({
      kind: "advanced",
      steps: ["npc", "stage", "world"],
    });
    expect(port.requests).toContainEqual({ kind: "stage", stage: from.id, stageName: from.name });
    expect(port.requests).not.toContainEqual({ kind: "stage", stage: to.id, stageName: to.name });
  });

  it("agent 回合：推它、再推他动手时所在的舞台，齐平后收 world", async () => {
    const npc = entry("戈特", "agent", 0);
    const port = makePort({
      states: [
        { order: order([npc], npc), round: round() },
        { order: order([entry("戈特", "agent", 1)], null), round: round() },
      ],
      stages: [stage("炉厅", ["戈特", "温娜"])],
    });

    expect(await advanceOnce(port)).toEqual({
      kind: "advanced",
      steps: ["npc", "stage", "world"],
    });
    expect(port.requests).toEqual([
      // 带视图版本：执行时比对，过期就拒。
      { kind: "npc", actor: "戈特", expectedVersion: 3 },
      // 舞台回合不带版本：上一回合已经改过世界。定位用 id，名字只为显示。
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅" },
      // world 占位也只带当前视图版本；它不跑模型，只收轮。
      { kind: "world", expectedVersion: 3 },
    ]);
  });

  it("actor 结果声明不需要舞台：只推 npc，齐平后仍收 world", async () => {
    const npc = entry("戈特", "agent", 0);
    const base = makePort({
      states: [
        { order: order([npc], npc), round: round() },
        { order: order([entry("戈特", "agent", 1)], null), round: round() },
      ],
      stages: [stage("炉厅", ["戈特"])],
    });
    const requests: TurnRequest[] = [];
    const port: AdvancePort = {
      ...base,
      runTurn: async (request) => {
        requests.push(request);
        return {
          jobId: "job-1",
          result: request.kind === "npc" ? { ok: true, needsStage: false } : null,
        } as TurnJob;
      },
    };

    expect(await advanceOnce(port)).toEqual({ kind: "advanced", steps: ["npc", "world"] });
    expect(requests.map((request) => request.kind)).toEqual(["npc", "world"]);
  });

  it("视图过期就重读重算一次，不是这一回合的失败", async () => {
    const npc = entry("戈特", "agent", 0);
    const stale = entry("温娜", "agent", 0);
    let attempt = 0;
    const requests: TurnRequest[] = [];
    const port: AdvancePort = {
      readState: async () => {
        // 第一次读到旧版本（npc 已换人），重读之后才是真的下一位。
        return attempt === 0
          ? { order: order([npc], npc, 3), round: round() }
          : { order: order([npc, stale], stale, 4), round: round() };
      },
      readStageMap: async () => [],
      runTurn: async (request) => {
        requests.push(request);
        attempt += 1;
        if (attempt === 1) {
          // 服务端给的是独立错误码 stale_view，客户端按码分支。
          throw new TurnJobFailure("stale_view", "视图已过期: 读到的是 version 3，当前 4");
        }
        return { jobId: "job-1" } as TurnJob;
      },
    };

    expect(await advanceOnce(port)).toEqual({ kind: "advanced", steps: ["npc"] });
    // 第二次用的是重读后的版本。
    expect(requests).toEqual([
      { kind: "npc", actor: "戈特", expectedVersion: 3 },
      { kind: "npc", actor: "温娜", expectedVersion: 4 },
    ]);
  });

  it("别的失败原样抛出：不把「已有回合在跑」当过期来重试", async () => {
    const npc = entry("戈特", "agent", 0);
    const port = makePort({ states: [{ order: order([npc], npc), round: round() }] });
    const failing: AdvancePort = {
      ...port,
      runTurn: async () => {
        throw new TurnJobFailure("invalid_state", "这一局已有回合在跑");
      },
    };
    await expect(advanceOnce(failing)).rejects.toThrow("已有回合在跑");
  });

  it("不在任何舞台上的 actor 跳过舞台回合；本轮没齐平时也不收 world", async () => {
    const npc = entry("戈特", "agent", 0);
    const port = makePort({
      states: [
        { order: order([npc], npc), round: round() },
        {
          order: order(
            [entry("戈特", "agent", 1), entry("温娜", "agent", 0)],
            entry("温娜", "agent", 0),
          ),
          round: round(),
        },
      ],
      // 名单里没有他：只推 npc，不推舞台。
      stages: [stage("炉厅", ["温娜"])],
    });

    expect(await advanceOnce(port)).toEqual({ kind: "advanced", steps: ["npc"] });
    expect(port.requests.map((request) => request.kind)).toEqual(["npc"]);
  });
});

describe("advanceAfterPlayer", () => {
  it("玩家动作之后补 stage；本轮齐平再补 world", async () => {
    const actor = entry("无名旅人", "player", 1);
    const port = makePort({
      states: [{ order: order([actor], actor), round: round() }],
    });

    expect(await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" })).toEqual({
      kind: "advanced",
      steps: ["stage", "world"],
    });
    expect(port.requests).toEqual([
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅" },
      { kind: "world", expectedVersion: 3 },
    ]);
  });

  it("玩家动作声明不需要舞台：跳过 stage，但仍检查 world", async () => {
    const actor = entry("无名旅人", "player", 1);
    const port = makePort({
      states: [{ order: order([actor], actor), round: round() }],
    });

    expect(
      await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" }, { needsStage: false }),
    ).toEqual({ kind: "advanced", steps: ["world"] });
    expect(port.requests).toEqual([{ kind: "world", expectedVersion: 3 }]);
  });

  it("本轮没齐平就只补 stage，不提前收 world", async () => {
    const actor = entry("无名旅人", "player", 1);
    const other = entry("戈特", "agent", 0);
    const port = makePort({
      states: [{ order: order([actor, other], other), round: round() }],
    });

    expect(await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" })).toEqual({
      kind: "advanced",
      steps: ["stage"],
    });
    expect(port.requests).toEqual([{ kind: "stage", stage: "stage-炉厅", stageName: "炉厅" }]);
  });
});
