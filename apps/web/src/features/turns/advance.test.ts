import { type Job, JobFailure } from "@ai-trpg/api-client/job";
import type { TurnRequest } from "@ai-trpg/api-client/orchestration";
import {
  type AdvancePort,
  advanceAfterPlayer,
  advanceEach,
  type EmptyOutcome,
  stageOfActor,
} from "@ai-trpg/api-client/orchestration";
import { describe, expect, it } from "vitest";
import type { ActionOrder } from "../action-order/useActionOrder";

type SlotOptions = {
  control?: "agent" | "player";
  acted?: boolean;
  empty?: boolean;
  alive?: boolean;
  /** 哪条车道；缺省是 `line` 那条没有舞台的线。 */
  laneId?: string | null;
};

/** 一个槽位：下标即名次，所以这里不再另存 position。 */
function slot(actorName: string, options: SlotOptions = {}) {
  return {
    actorId: `id-${actorName}`,
    actorName,
    agility: 5,
    laneId: options.laneId ?? null,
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
    stageSeq: 1,
    actors: actors.map((actor, at) => ({
      id: `id-${actor}`,
      name: actor,
      signatureSeq: at + 1,
      concealed: false,
    })),
  };
}

/** 按快照折出来的读数：名单 = 每条车道第一个没走过账的槽位；不给车道就是一条线。 */
function order(
  slots: ReturnType<typeof slot>[],
  options: {
    status?: "active" | "completed";
    worldTurnPending?: boolean;
    gameVersion?: number;
  } = {},
): ActionOrder {
  const lanes = new Map<string | null, ReturnType<typeof slot>[]>();
  for (const item of slots) {
    lanes.set(item.laneId, [...(lanes.get(item.laneId) ?? []), item]);
  }
  const nextActors = [...lanes.entries()]
    .map(([laneId, heads]) => ({ laneId, head: heads.find((item) => !item.acted) }))
    .filter(
      (entry): entry is { laneId: string | null; head: ReturnType<typeof slot> } =>
        entry.head !== undefined,
    )
    .map(({ laneId, head }) => ({
      actorId: head.actorId,
      actorName: head.actorName,
      control: head.control,
      alive: head.alive,
      laneId,
    }));
  return {
    layout: "line",
    id: "order-1",
    status: options.status ?? "active",
    createdAt: "2026-01-02T03:04:05.000Z",
    completedAt: null,
    gameClock: 4,
    gameVersion: options.gameVersion ?? 3,
    slots,
    nextActors,
    worldTurnPending:
      options.worldTurnPending ?? (slots.length > 0 && slots.every((item) => item.acted)),
    stageTurns: [],
  };
}

/**
 * 记下所有请求、按剧本回状态的端口。给了 `onTurn` 时，每跑完一回合就把新状态追加进
 * `states`：真服务端也是这个节奏。
 */
function makePort(script: {
  states: (ActionOrder | null)[];
  stages?: ReturnType<typeof stage>[];
  /** 回合跑完之后的世界：不写就是「什么都没变」。 */
  onTurn?: (request: TurnRequest) => ActionOrder | null;
  /** actor 回合的结果声明：缺省按「需要舞台」处理。 */
  needsStage?: boolean;
  /** 结果指定的表达舞台：缺省由编排按出处推。 */
  expressStage?: { id: string; name: string };
  /** 空回合的返回：缺省不需要补舞台回合。 */
  emptyOutcome?: EmptyOutcome;
}) {
  const requests: TurnRequest[] = [];
  const emptyCalls: { actors: string[]; expectedVersion?: number }[] = [];
  let read = 0;
  const port: AdvancePort & {
    requests: TurnRequest[];
    emptyCalls: { actors: string[]; expectedVersion?: number }[];
  } = {
    requests,
    emptyCalls,
    readState: async () => {
      const value = script.states[Math.min(read, script.states.length - 1)] ?? null;
      read += 1;
      return value;
    },
    readStageMap: async () => script.stages ?? [],
    runTurn: async (request) => {
      requests.push(request);
      if (script.onTurn !== undefined) {
        script.states.push(script.onTurn(request));
      }
      if (script.needsStage === false && request.kind === "agent") {
        return { jobId: "job-1", result: { ok: true, needsStage: false } } as Job;
      }
      if (script.expressStage !== undefined && request.kind === "agent") {
        return {
          jobId: "job-1",
          result: { ok: true, needsStage: true, stage: script.expressStage },
        } as Job;
      }
      return { jobId: "job-1" } as Job;
    },
    runEmptyTurn: async (actors, expectedVersion) => {
      emptyCalls.push({
        actors: [...actors],
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      });
      return script.emptyOutcome ?? {};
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
      {
        id: "s1",
        name: "炉厅",
        stageSeq: 4,
        actors: [{ id: "a-2", name: "戈特", signatureSeq: 2, concealed: false }],
      },
      {
        id: "s2",
        name: "后院",
        stageSeq: 6,
        actors: [{ id: "a-1", name: "戈特", signatureSeq: 1, concealed: false }],
      },
    ];
    expect(stageOfActor(stages, "a-1")?.id).toBe("s2");
    expect(stageOfActor(stages, "a-2")?.id).toBe("s1");
  });
});

describe("advanceEach", () => {
  it("没有顺位就先要一条，不瞎推", async () => {
    const port = makePort({ states: [null] });
    expect(await advanceEach(port)).toEqual({ kind: "no-order" });
    expect(port.requests).toEqual([]);
  });

  it("每个人每遍只推一次：最后一个槽位移到数组首位才算走完", async () => {
    const a = slot("甲");
    const b = slot("乙");
    const port = makePort({ states: [order([a, b]), order([b])] });
    expect((await port.readState())?.nextActors[0]?.actorName).toBe("甲");
    expect((await port.readState())?.nextActors[0]?.actorName).toBe("乙");
  });

  it("这一遍全走完但 world 还没收：先补 world，不推下一位", async () => {
    const done = slot("戈特", { acted: true });
    const port = makePort({ states: [order([done])] });
    expect(await advanceEach(port)).toEqual({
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
    expect(await advanceEach(port)).toEqual({
      kind: "idle",
      reason: "这一遍已收尾，开一条新的顺位",
    });
    expect(port.requests).toEqual([]);
  });

  it("轮到死者不跳过：替他记一个空回合，时间照走一格", async () => {
    const dead = slot("戈特", { alive: false });
    const port = makePort({ states: [order([dead])] });
    expect(await advanceEach(port)).toEqual({ kind: "advanced", steps: ["empty"] });
    expect(port.emptyCalls).toEqual([{ actors: ["戈特"], expectedVersion: 3 }]);
    // 不跑模型、不推舞台：死者没有动作可编。
    expect(port.requests).toEqual([]);
  });

  it("空回合外观通知到舞台：补一次舞台回合，指定舞台优先", async () => {
    const dead = slot("戈特", { alive: false });
    const first = order([dead, slot("温娜")]);
    const after = order([slot("戈特", { alive: false, acted: true, empty: true }), slot("温娜")]);
    const port = makePort({
      states: [first, first, first, after],
      stages: [stage("炉厅", ["戈特", "温娜"])],
      emptyOutcome: { needsStage: true, stage: { id: "stage-炉厅", name: "炉厅" } },
    });
    expect(await advanceEach(port)).toEqual({ kind: "advanced", steps: ["empty", "stage"] });
    expect(port.requests).toEqual([
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅", expectedVersion: 3 },
    ]);
  });

  it("轮到玩家就跳过，把决定交回界面", async () => {
    const player = slot("无名旅人", { control: "player" });
    const port = makePort({ states: [order([player])] });
    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "id-无名旅人", actorName: "无名旅人" }],
    });
    expect(port.requests).toEqual([]);
    expect(port.emptyCalls).toEqual([]);
  });

  it("agent 回合：推它、再推他动手时所在的舞台，走完这一遍后收 world", async () => {
    const npc = slot("戈特");
    const port = makePort({
      states: [order([npc])],
      stages: [stage("炉厅", ["戈特", "温娜"])],
      onTurn: () => order([slot("戈特", { acted: true })]),
    });

    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: ["agent", "stage", "world"],
      closedOrderId: "order-1",
    });
    expect(port.requests).toEqual([
      // 带视图版本：执行时比对，过期就拒。
      { kind: "agent", actor: "戈特", expectedVersion: 3 },
      // 舞台回合重读后带最新版本；定位用 id，名字只为显示。
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅", expectedVersion: 3 },
      // world 占位也只带当前视图版本；它不跑模型，只收尾。
      { kind: "world", expectedVersion: 3 },
    ]);
  });

  it("舞台回合带推进前重读到的版本", async () => {
    const npc = slot("戈特");
    const port = makePort({
      states: [
        order([npc], { gameVersion: 3 }),
        order([npc], { gameVersion: 3 }),
        order([slot("戈特", { acted: true })], { gameVersion: 4 }),
      ],
      stages: [stage("炉厅", ["戈特"])],
    });

    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: ["agent", "stage", "world"],
      closedOrderId: "order-1",
    });
    expect(port.requests).toEqual([
      { kind: "agent", actor: "戈特", expectedVersion: 3 },
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅", expectedVersion: 4 },
      { kind: "world", expectedVersion: 4 },
    ]);
  });

  it("actor 结果声明不需要舞台：只推 npc，走完这一遍仍收 world", async () => {
    const npc = slot("戈特");
    const port = makePort({
      states: [order([npc])],
      stages: [stage("炉厅", ["戈特"])],
      onTurn: () => order([slot("戈特", { acted: true })]),
      needsStage: false,
    });

    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: ["agent", "world"],
      closedOrderId: "order-1",
    });
    expect(port.requests.map((request) => request.kind)).toEqual(["agent", "world"]);
  });

  it("move 过之后推的是他出手那一处（A），不是到达的那一处（B）", async () => {
    const from = stage("炉厅", ["戈特"]);
    const to = stage("后院", ["戈特"]);
    const port = makePort({
      states: [order([slot("戈特")])],
      onTurn: () => order([slot("戈特", { acted: true })]),
    });
    // 名单在回合之前读：读到 A；回合里他走到 B，此后再读就是 B。
    let reads = 0;
    port.readStageMap = async () => {
      reads += 1;
      return reads === 1 ? [from] : [to];
    };

    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: ["agent", "stage", "world"],
      closedOrderId: "order-1",
    });
    expect(port.requests).toContainEqual({
      kind: "stage",
      stage: from.id,
      stageName: from.name,
      expectedVersion: 3,
    });
    expect(port.requests).not.toContainEqual({
      kind: "stage",
      stage: to.id,
      stageName: to.name,
    });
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
          throw new JobFailure("stale_view", "视图已过期: 读到的是 version 3，当前 4");
        }
        return { jobId: "job-1" } as Job;
      },
      runEmptyTurn: async () => ({}),
    };

    expect(await advanceEach(port)).toEqual({ kind: "advanced", steps: ["agent"] });
    // 第二次用的是重读后的版本。
    expect(requests).toEqual([
      { kind: "agent", actor: "戈特", expectedVersion: 3 },
      { kind: "agent", actor: "温娜", expectedVersion: 4 },
    ]);
  });

  it("别的失败原样抛出：不把「已有回合在跑」当过期来重试", async () => {
    const port = makePort({ states: [order([slot("戈特")])] });
    const failing: AdvancePort = {
      ...port,
      runTurn: async () => {
        throw new JobFailure("invalid_state", "这一局已有回合在跑");
      },
    };
    await expect(advanceEach(failing)).rejects.toThrow("已有回合在跑");
  });

  it("分车道：一次把每条车道的下一个都推了，谁也不必等谁", async () => {
    const a1 = slot("甲", { laneId: "stage-a" });
    const b1 = slot("乙", { laneId: "stage-b" });
    const walked = slot("甲", { laneId: "stage-a", acted: true });
    const both = [walked, slot("乙", { laneId: "stage-b", acted: true })];
    const port = makePort({
      states: [order([a1, b1])],
      needsStage: false,
      // 推完一个勾掉一个：下一个人之前重读。
      onTurn: (request) =>
        request.kind === "agent" && request.actor === "甲" ? order([walked, b1]) : order(both),
    });

    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: ["agent", "agent", "world"],
      closedOrderId: "order-1",
    });
    expect(
      port.requests.map((request) => (request.kind === "agent" ? request.actor : request.kind)),
    ).toEqual(["甲", "乙", "world"]);
  });

  it("分车道：玩家控制的角色跳过，别的车道照推", async () => {
    const player = slot("无名旅人", { control: "player", laneId: "stage-a" });
    const npc = slot("乙", { laneId: "stage-b" });
    const port = makePort({ states: [order([player, npc])], needsStage: false });

    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: ["agent"],
      waiting: [{ actorId: "id-无名旅人", actorName: "无名旅人" }],
    });
    expect(port.requests.map((request) => request.kind)).toEqual(["agent"]);
  });

  it("NPC 位移：结果指定到达地，就推到达地而不是他出手的地方", async () => {
    const port = makePort({
      states: [order([slot("无名旅人")])],
      // 回合之前读到的出处是炉厅。
      stages: [stage("炉厅", ["无名旅人"]), stage("后院", [])],
      expressStage: { id: "stage-后院", name: "后院" },
    });

    await advanceEach(port);
    expect(
      port.requests.map((request) => (request.kind === "stage" ? request.stage : request.kind)),
    ).toEqual(["agent", "stage-后院"]);
  });

  it("推过的作业有落账后缺口：连同结果一起带回，不丢失", async () => {
    const npc = slot("戈特");
    const port = makePort({
      states: [order([npc]), order([npc]), order([slot("戈特", { acted: true })])],
      stages: [stage("炉厅", ["戈特"])],
      needsStage: false,
    });
    port.runTurn = async (request) =>
      ({
        jobId: "job-1",
        kind: request.kind,
        queue: "turns",
        status: "succeeded",
        result:
          request.kind === "agent"
            ? { ok: true, needsStage: false, incomplete: { appearance: "渲染超时" } }
            : { ok: true },
      }) as Job;

    expect(await advanceEach(port)).toEqual({
      kind: "advanced",
      steps: ["agent", "world"],
      closedOrderId: "order-1",
      notices: [
        {
          tone: "degraded",
          message: "回合已落账，但外观未重算（渲染超时）",
          retryable: false,
        },
      ],
    });
  });

  it("不在任何舞台上的 actor 跳过舞台回合；这一遍没走完也不收 world", async () => {
    const port = makePort({
      states: [order([slot("戈特")])],
      // 名单里没有他：只推 npc，不推舞台。
      stages: [stage("炉厅", ["温娜"])],
      // 这一遍没走完：还有一个人没走过。
      onTurn: () => order([slot("戈特", { acted: true }), slot("温娜")]),
    });

    expect(await advanceEach(port)).toEqual({ kind: "advanced", steps: ["agent"] });
    expect(port.requests.map((request) => request.kind)).toEqual(["agent"]);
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
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅", expectedVersion: 3 },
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

  it("玩家位移：结果给了到达地就推到达地，不用动作之前的舞台", async () => {
    const actor = slot("无名旅人", { control: "player", acted: true });
    const port = makePort({ states: [order([actor])] });

    await advanceAfterPlayer(
      port,
      { id: "stage-炉厅", name: "炉厅" },
      {
        expressStage: { id: "stage-后院", name: "后院" },
      },
    );
    expect(port.requests[0]).toEqual({
      kind: "stage",
      stage: "stage-后院",
      stageName: "后院",
      expectedVersion: 3,
    });
  });

  it("这一遍没走完就只补 stage，不提前收 world", async () => {
    const actor = slot("无名旅人", { control: "player", acted: true });
    const other = slot("戈特");
    const port = makePort({ states: [order([actor, other])] });

    expect(await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" })).toEqual({
      kind: "advanced",
      steps: ["stage"],
    });
    expect(port.requests).toEqual([
      { kind: "stage", stage: "stage-炉厅", stageName: "炉厅", expectedVersion: 3 },
    ]);
  });

  it("补推的舞台作业有缺口：一并带回", async () => {
    const actor = slot("无名旅人", { control: "player", acted: true });
    const port = makePort({ states: [order([actor])] });
    port.runTurn = async (request) =>
      ({
        jobId: "job-1",
        kind: request.kind,
        queue: "turns",
        status: "succeeded",
        result:
          request.kind === "stage"
            ? { ok: true, incomplete: { deathScan: "模型超时" } }
            : { ok: true },
      }) as Job;

    expect(await advanceAfterPlayer(port, { id: "stage-炉厅", name: "炉厅" })).toEqual({
      kind: "advanced",
      steps: ["stage", "world"],
      closedOrderId: "order-1",
      notices: [
        {
          tone: "degraded",
          message: "回合已落账，但死亡名单未扫描（模型超时）",
          retryable: false,
        },
      ],
    });
  });
});
