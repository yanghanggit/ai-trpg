import { describe, expect, it } from "vitest";
import type { ActionOrder } from "../action-order/useActionOrder";
import { type AdvancePort, advanceAfterPlayer, advanceOnce, stageOfActor } from "./advance";
import type { TurnRequest } from "./api";
import { type TurnJob, TurnJobFailure } from "./turnJob";

type SlotOptions = {
  control?: "agent" | "player";
  acted?: boolean;
  empty?: boolean;
  alive?: boolean;
};

/** 一个槽位：下标即名次，所以这里不再另存 position。 */
function slot(actorName: string, options: SlotOptions = {}) {
  return {
    actorId: `id-${actorName}`,
    actorName,
    agility: 5,
    alive: options.alive ?? true,
    control: options.control ?? ("agent" as const),
    acted: options.acted ?? false,
    empty: options.empty ?? false,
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

/** 按计划折出来的读数：下一个 = 第一个没走过账的槽位。 */
function order(
  slots: ReturnType<typeof slot>[],
  options: { status?: "active" | "completed"; worldPending?: boolean; gameVersion?: number } = {},
): ActionOrder {
  const next = slots.find((item) => !item.acted) ?? null;
  return {
    strategy: "line",
    id: "order-1",
    status: options.status ?? "active",
    createdAt: "2026-01-02T03:04:05.000Z",
    completedAt: null,
    clock: 4,
    gameVersion: options.gameVersion ?? 3,
    slots,
    nextActor:
      next === null
        ? null
        : {
            actorId: next.actorId,
            actorName: next.actorName,
            control: next.control,
            alive: next.alive,
          },
    worldPending: options.worldPending ?? (slots.length > 0 && slots.every((item) => item.acted)),
    stages: [],
  };
}

/** 一个记下所有请求、按剧本回状态的端口。 */
function makePort(script: { states: (ActionOrder | null)[]; stages?: ReturnType<typeof stage>[] }) {
  const requests: TurnRequest[] = [];
  const passes: string[][] = [];
  let read = 0;
  const port: AdvancePort & { requests: TurnRequest[]; passes: string[][] } = {
    requests,
    passes,
    readState: async () => {
      const value = script.states[Math.min(read, script.states.length - 1)] ?? null;
      read += 1;
      return value;
    },
    readStageMap: async () => script.stages ?? [],
    runTurn: async (request) => {
      requests.push(request);
      return { jobId: "job-1" } as TurnJob;
    },
    runPass: async (actors) => {
      passes.push([...actors]);
    },
  };
  return port;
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

describe("advanceOnce", () => {
  it("没有顺位就先要一条，不瞎推", async () => {
    const port = makePort({ states: [null] });
    expect(await advanceOnce(port)).toEqual({ kind: "no-order" });
    expect(port.requests).toEqual([]);
  });

  it("每个人每遍只推一次：最后一个槽位移到数组首位才算走完", async () => {
    const a = slot("甲");
    const b = slot("乙");
    const port = makePort({ states: [order([a, b]), order([b])] });
    expect((await port.readState())?.nextActor?.actorName).toBe("甲");
    expect((await port.readState())?.nextActor?.actorName).toBe("乙");
  });

  it("这一遍全走完但 world 还没收：先补 world，不推下一位", async () => {
    const done = slot("戈特", { acted: true });
    const port = makePort({ states: [order([done])] });
    expect(await advanceOnce(port)).toEqual({
      kind: "advanced",
      steps: ["world"],
      // 收尾之后要删的就是这一条：`/current` 已经读不到它了，所以由编排带出来。
      closedOrderId: "order-1",
    });
    expect(port.requests).toEqual([{ kind: "world", expectedVersion: 3 }]);
  });

  it("已经收尾就停手：这一遍不能再推，下一遍要新开一条", async () => {
    const done = slot("戈特", { acted: true });
    const port = makePort({ states: [order([done], { status: "completed" })] });
    expect(await advanceOnce(port)).toEqual({
      kind: "idle",
      reason: "这一遍已收尾，开一条新的顺位",
    });
    expect(port.requests).toEqual([]);
  });

  it("轮到死者不跳过：替他记一个空回合，时间照走一格", async () => {
    const dead = slot("戈特", { alive: false });
    const port = makePort({ states: [order([dead])] });
    expect(await advanceOnce(port)).toEqual({ kind: "advanced", steps: ["pass"] });
    expect(port.passes).toEqual([["戈特"]]);
    // 不跑模型、不推舞台：死者没有动作可编。
    expect(port.requests).toEqual([]);
  });

  it("轮到玩家就停下，把决定交回界面", async () => {
    const player = slot("无名旅人", { control: "player" });
    const port = makePort({ states: [order([player])] });
    expect(await advanceOnce(port)).toEqual({
      kind: "player",
      actorId: "id-无名旅人",
      actorName: "无名旅人",
    });
    expect(port.requests).toEqual([]);
  });

  it("agent 回合：推它、再推他动手时所在的舞台，走完这一遍后收 world", async () => {
    const npc = slot("戈特");
    const port = makePort({
      states: [order([npc]), order([slot("戈特", { acted: true })])],
      stages: [stage("炉厅", ["戈特", "温娜"])],
    });

    expect(await advanceOnce(port)).toEqual({
      kind: "advanced",
      steps: ["npc", "stage", "world"],
      closedOrderId: "order-1",
    });
    expect(port.requests).toEqual([
      // 带视图版本：执行时比对，过期就拒。
      { kind: "npc", actor: "戈特", expectedVersion: 3 },
      // 舞台回合不带版本：上一回合已经改过世界。定位用 id，名字只为显示。
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅" },
      // world 占位也只带当前视图版本；它不跑模型，只收尾。
      { kind: "world", expectedVersion: 3 },
    ]);
  });

  it("actor 结果声明不需要舞台：只推 npc，走完这一遍仍收 world", async () => {
    const npc = slot("戈特");
    const port = makePort({
      states: [order([npc]), order([slot("戈特", { acted: true })])],
      stages: [stage("炉厅", ["戈特"])],
    });
    port.runTurn = async (request) => {
      port.requests.push(request);
      return {
        jobId: "job-1",
        result: request.kind === "npc" ? { ok: true, needsStage: false } : null,
      } as TurnJob;
    };

    expect(await advanceOnce(port)).toEqual({
      kind: "advanced",
      steps: ["npc", "world"],
      closedOrderId: "order-1",
    });
    expect(port.requests.map((request) => request.kind)).toEqual(["npc", "world"]);
  });

  it("move 过之后推的是他出手那一处（A），不是到达的那一处（B）", async () => {
    const from = stage("炉厅", ["戈特"]);
    const to = stage("后院", ["戈特"]);
    const port = makePort({
      states: [order([slot("戈特")]), order([slot("戈特", { acted: true })])],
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
      closedOrderId: "order-1",
    });
    expect(port.requests).toContainEqual({ kind: "stage", stage: from.id, stageName: from.name });
    expect(port.requests).not.toContainEqual({ kind: "stage", stage: to.id, stageName: to.name });
  });

  it("视图过期就重读重算一次，不是这一回合的失败", async () => {
    let attempt = 0;
    const requests: TurnRequest[] = [];
    const port: AdvancePort = {
      readState: async () => {
        // 第一次读到旧版本（npc 已换人），重读之后才是真的下一位。
        return attempt === 0
          ? order([slot("戈特")], { gameVersion: 3 })
          : order([slot("温娜")], { gameVersion: 4 });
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
      runPass: async () => undefined,
    };

    expect(await advanceOnce(port)).toEqual({ kind: "advanced", steps: ["npc"] });
    // 第二次用的是重读后的版本。
    expect(requests).toEqual([
      { kind: "npc", actor: "戈特", expectedVersion: 3 },
      { kind: "npc", actor: "温娜", expectedVersion: 4 },
    ]);
  });

  it("别的失败原样抛出：不把「已有回合在跑」当过期来重试", async () => {
    const port = makePort({ states: [order([slot("戈特")])] });
    const failing: AdvancePort = {
      ...port,
      runTurn: async () => {
        throw new TurnJobFailure("invalid_state", "这一局已有回合在跑");
      },
    };
    await expect(advanceOnce(failing)).rejects.toThrow("已有回合在跑");
  });

  it("不在任何舞台上的 actor 跳过舞台回合；这一遍没走完也不收 world", async () => {
    const port = makePort({
      states: [order([slot("戈特")]), order([slot("戈特", { acted: true }), slot("温娜")])],
      // 名单里没有他：只推 npc，不推舞台。
      stages: [stage("炉厅", ["温娜"])],
    });

    expect(await advanceOnce(port)).toEqual({ kind: "advanced", steps: ["npc"] });
    expect(port.requests.map((request) => request.kind)).toEqual(["npc"]);
  });
});

describe("advanceAfterPlayer", () => {
  it("玩家动作之后补 stage；这一遍走完再补 world", async () => {
    const actor = slot("无名旅人", { control: "player", acted: true });
    const port = makePort({ states: [order([actor])] });

    expect(await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" })).toEqual({
      kind: "advanced",
      steps: ["stage", "world"],
      closedOrderId: "order-1",
    });
    expect(port.requests).toEqual([
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅" },
      { kind: "world", expectedVersion: 3 },
    ]);
  });

  it("玩家动作声明不需要舞台：跳过 stage，但仍检查 world", async () => {
    const actor = slot("无名旅人", { control: "player", acted: true });
    const port = makePort({ states: [order([actor])] });

    expect(
      await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" }, { needsStage: false }),
    ).toEqual({ kind: "advanced", steps: ["world"], closedOrderId: "order-1" });
    expect(port.requests).toEqual([{ kind: "world", expectedVersion: 3 }]);
  });

  it("这一遍没走完就只补 stage，不提前收 world", async () => {
    const actor = slot("无名旅人", { control: "player", acted: true });
    const other = slot("戈特");
    const port = makePort({ states: [order([actor, other])] });

    expect(await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" })).toEqual({
      kind: "advanced",
      steps: ["stage"],
    });
    expect(port.requests).toEqual([{ kind: "stage", stage: "stage-炉厅", stageName: "炉厅" }]);
  });
});
