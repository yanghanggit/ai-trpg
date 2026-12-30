/**
 * 编排：一次推进要走哪几步。
 *
 * 次序归客户端（`docs/action-order.md`）；服务器只给快照与读数。两条约束：
 * 「该谁了」是名单——`line` 恒不超过一项，`lanes` 每条车道一项，推进只有一条路；
 * 舞台只在回合结果要求时推：推结果指定的那一处，没指定就是动手的那一处。
 *
 * 一轮的格式固定成一次请求一件事，客户端在两发之间重读：GET 拿快照与折出来的读数，
 * POST 做一件事。所以这里不需要在本地记任何进度——进度就是那份读数。
 *
 * 本模块不认识网络：读顺位、读舞台名单、跑一个回合由调用方以 `AdvancePort` 注入，
 * 玩家端与开发期 CLI 各给自己的实现，规则只有这一份。
 */

import {
  isTerminalJob,
  type Job,
  JobFailure,
  type JobNotice,
  jobNoticesOf,
  outcomeOf,
} from "./job";
import type { components, paths } from "./schema";

export type ActionOrder = components["schemas"]["ActionOrder"];

/** 一个舞台的在场名单：定位用 id，名字只用来显示。 */
export type StageRoster = components["schemas"]["GameStageMap"]["stages"][number];

/** 一次玩家回合的请求体：至少一条动作；动作形状来自契约，不另抄一份。 */
export type PlayerTurn = paths["/api/v1/games/{game}/actors/{actor}/actions"]["post"] extends {
  requestBody: { content: { "application/json": infer Body } };
}
  ? Omit<Body, "expectedVersion">
  : never;

/** 回合里的一条动作；不带动词时是 `never`。 */
export type PlayerAction = NonNullable<PlayerTurn["actions"]>[number];

/** 一个回合的请求：调用方只负责把它们排成一次请求。 */
export type TurnRequest =
  | { kind: "agent"; actor: string; expectedVersion?: number }
  | { kind: "player"; actor: string; turn: PlayerTurn; expectedVersion?: number }
  | {
      kind: "stage";
      /** 舞台引用：编排给 id（服务端 id 与名字都收，名字重了会要求改 id）。 */
      stage: string;
      /** 只用来显示的舞台名：服务端不读它。 */
      stageName?: string;
      expectedVersion?: number;
    }
  | { kind: "world"; expectedVersion?: number };

export type Reader<T> = () => Promise<T>;

/** 空回合的返回：外观通知到舞台时需要补一次舞台回合。 */
export type EmptyOutcome = {
  needsStage?: boolean;
  stage?: { id: string; name: string };
};

/** 一次编排要用到的三件事：读当前顺位、读舞台名单、跑一个回合。 */
export type AdvancePort = {
  readState: Reader<ActionOrder | null>;
  readStageMap: () => Promise<StageRoster[]>;
  runTurn: (request: TurnRequest) => Promise<Job>;
  /**
   * 空回合：轮到过、不产生动作。死者的那一格走这条。
   *
   * 它有自己的作业，但不是一次 `runTurn`，所以单独一个口。
   */
  runEmptyTurn: (actors: readonly string[], expectedVersion?: number) => Promise<EmptyOutcome>;
};

export type AdvanceStepKind = "empty" | "agent" | "stage" | "world";

export type AdvanceResult =
  | { kind: "no-order" }
  | { kind: "idle"; reason: string }
  | { kind: "player"; actorId: string; actorName: string }
  | {
      kind: "advanced";
      steps: AdvanceStepKind[];
      /**
       * 这一下收尾了的话，收起的是哪一条：删除要 id，而收尾之后 `/current` 就读不到它。
       */
      closedOrderId?: string;
      /** 名单上轮到、但由人拿主意的人：批量推进跳过他们，不算失败。 */
      waiting?: { actorId: string; actorName: string }[];
      /** 推过的作业留下的落账后缺口。 */
      notices?: JobNotice[];
    };

/**
 * 这个 actor 现在在哪个舞台：舞台回合推的是「他动手时所在的那一处」。
 *
 * 按 id 找，不按名字：同名角色分处两个舞台是可能的，按名字取第一个会推到别人的舞台去。
 */
export function stageOfActor(stages: StageRoster[], actorId: string): StageRoster | undefined {
  return stages.find((stage) => stage.actors.some((actor) => actor.id === actorId));
}

/**
 * 这个回合是否留下需要舞台表达的东西。
 *
 * 结果缺省按“需要”处理：旧作业、测试替身或未来新增的作业层没有给出结论时，
 * 宁可多推一次舞台，也不让环境停留在旧值。
 */
export function needsStageOf(job: Job): boolean {
  return job.result?.needsStage ?? true;
}

/** 结果指定的表达舞台：位移是到达地，其余是出处。 */
export function expressStageOf(job: Job): { id: string; name: string } | undefined {
  return job.result?.stage;
}

/** 视图过期是我们自己簿记的错：重读一次就能继续，不是这一回合的失败。 */
function isStaleView(error: unknown): boolean {
  return error instanceof JobFailure && error.code === "stale_view";
}

/**
 * 每个槽位都走过、world 还没收时，补一次 world 占位回合。
 *
 * 返回是否真的推了。占位回合不改世界内容，只把这一遍收掉；重复调用不会发生，
 * 因为调用前先看读数上的 `worldTurnPending`。
 */
async function runWorldIfPending(
  port: AdvancePort,
  order: ActionOrder | null,
): Promise<{ closedOrderId: string; notices: JobNotice[] } | null> {
  if (order === null || order.status !== "active" || !order.worldTurnPending) {
    return null;
  }
  const job = await port.runTurn({ kind: "world", expectedVersion: order.gameVersion });
  return { closedOrderId: order.id, notices: jobNoticesOf(job) };
}

/** 名单上的一个人：`control` 与生死都是读出时补的当下事实。 */
type NextActor = ActionOrder["nextActors"][number];

/** 舞台回合的请求：推进前重读，带最新视图版本（上一回合已改过世界）。 */
async function stageTurnOf(
  port: AdvancePort,
  stage: { id: string; name: string },
): Promise<TurnRequest> {
  const fresh = await port.readState();
  return {
    kind: "stage",
    stage: stage.id,
    stageName: stage.name,
    ...(fresh === null ? {} : { expectedVersion: fresh.gameVersion }),
  };
}

/** 推一个人：死者记空回合，其余交给 agent 决定，再按结果推他动手时所在的舞台。 */
async function pushOne(
  port: AdvancePort,
  order: ActionOrder,
  next: NextActor,
): Promise<{ steps: AdvanceStepKind[]; notices: JobNotice[] }> {
  if (!next.alive) {
    const outcome = await port.runEmptyTurn([next.actorName], order.gameVersion);
    const steps: AdvanceStepKind[] = ["empty"];
    const notices: JobNotice[] = [];
    if (outcome.needsStage === true) {
      const express = outcome.stage ?? stageOfActor(await port.readStageMap(), next.actorId);
      if (express !== undefined) {
        const stageJob = await port.runTurn(await stageTurnOf(port, express));
        notices.push(...jobNoticesOf(stageJob));
        steps.push("stage");
      }
    }
    return { steps, notices };
  }

  // 出处要在回合之前读：move 当场换舞台，事后读到的就是到达地。
  const before = stageOfActor(await port.readStageMap(), next.actorId);

  const agentJob = await port.runTurn({
    kind: "agent",
    actor: next.actorName,
    expectedVersion: order.gameVersion,
  });
  const steps: AdvanceStepKind[] = ["agent"];
  const notices = jobNoticesOf(agentJob);

  const stage = expressStageOf(agentJob) ?? before;
  if (stage !== undefined && needsStageOf(agentJob)) {
    const stageJob = await port.runTurn(await stageTurnOf(port, stage));
    notices.push(...jobNoticesOf(stageJob));
    steps.push("stage");
  }
  return { steps, notices };
}

function settled(
  steps: AdvanceStepKind[],
  closed: string | null,
  waiting?: { actorId: string; actorName: string }[],
  notices: readonly JobNotice[] = [],
): AdvanceResult {
  return {
    kind: "advanced",
    steps,
    ...(closed === null ? {} : { closedOrderId: closed }),
    ...(waiting === undefined || waiting.length === 0 ? {} : { waiting }),
    ...(notices.length === 0 ? {} : { notices: [...notices] }),
  };
}

/**
 * 推进一步：把名单上能推的都推了，每个车道一个；玩家控制的角色跳过，回在 `waiting` 里。
 *
 * 车道之间不等谁，走完的车道自然不再出现。视图过期重读重算——批量推进里前一个人的
 * 回合会改版本。
 */
export async function advanceEach(
  port: AdvancePort,
  options: { retryOnStale?: boolean } = {},
): Promise<AdvanceResult> {
  try {
    return await advanceAllLanes(port);
  } catch (error) {
    if (options.retryOnStale === false || !isStaleView(error)) {
      throw error;
    }
    return await advanceAllLanes(port);
  }
}

async function advanceAllLanes(port: AdvancePort): Promise<AdvanceResult> {
  const order = await port.readState();
  if (order === null) {
    return { kind: "no-order" };
  }
  const closedFirst = await runWorldIfPending(port, order);
  if (closedFirst !== null) {
    return settled(["world"], closedFirst.closedOrderId, undefined, closedFirst.notices);
  }
  if (order.status === "completed") {
    return { kind: "idle", reason: "这一遍已收尾，开一条新的顺位" };
  }
  if (order.nextActors.length === 0) {
    return { kind: "idle", reason: "名单上已经没人了" };
  }

  const steps: AdvanceStepKind[] = [];
  const waiting: { actorId: string; actorName: string }[] = [];
  const notices: JobNotice[] = [];
  // 每人之前重读：前面的人可能已经改过世界。这份名单只用来知道该问哪些车道。
  for (const head of order.nextActors) {
    const current = await port.readState();
    if (current === null || current.status !== "active" || current.worldTurnPending) {
      break;
    }
    const next =
      current.nextActors.find((candidate) => candidate.actorId === head.actorId) ??
      current.nextActors.find((candidate) => candidate.laneId === head.laneId);
    if (next === undefined) {
      continue;
    }
    if (next.alive && next.control === "player") {
      waiting.push({ actorId: next.actorId, actorName: next.actorName });
      continue;
    }
    const pushed = await pushOne(port, current, next);
    steps.push(...pushed.steps);
    notices.push(...pushed.notices);
  }

  const closed = await runWorldIfPending(port, await port.readState());
  if (closed !== null) {
    steps.push("world");
    notices.push(...closed.notices);
  }
  return settled(steps, closed?.closedOrderId ?? null, waiting, notices);
}

/**
 * 玩家动作之后的编排：动作已经由玩家提交并落账，这里只补它欠的 stage 与 world。
 *
 * `stage` 是动作之前所在的那一处（move 已把人送走，事后再读就是到达地）；作业结果
 * 指定了表达舞台时以结果为准。不需要舞台时仍然检查 world 是否该收尾。
 */
export async function advanceAfterPlayer(
  port: AdvancePort,
  stage: { id: string; name: string },
  options: { needsStage?: boolean; expressStage?: { id: string; name: string } } = {},
): Promise<AdvanceResult> {
  const steps: AdvanceStepKind[] = [];
  const notices: JobNotice[] = [];
  if (options.needsStage ?? true) {
    const express = options.expressStage ?? stage;
    const stageJob = await port.runTurn(await stageTurnOf(port, express));
    notices.push(...jobNoticesOf(stageJob));
    steps.push("stage");
  }
  const closed = await runWorldIfPending(port, await port.readState());
  if (closed !== null) {
    steps.push("world");
    notices.push(...closed.notices);
  }
  return settled(steps, closed?.closedOrderId ?? null, undefined, notices);
}

/**
 * 轮询一个作业直到终态；失败按作业留下的错误码抛出。
 *
 * 与编排放在一起，是因为两处都要它，而它的口径只有一条：入队不等于回合发生过，
 * 结果只认终态。
 */
export async function waitForJob(
  job: Job,
  read: (jobId: string) => Promise<Job>,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<Job> {
  const deadline = Date.now() + (options.timeoutMs ?? 120_000);
  const intervalMs = options.intervalMs ?? 400;
  let current = job;
  while (!isTerminalJob(current)) {
    if (Date.now() > deadline) {
      throw new Error(`回合超时：${job.jobId}（当前 ${current.status}）`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    current = await read(job.jobId);
  }
  const outcome = outcomeOf(current);
  if (!outcome.ok) {
    throw new JobFailure(outcome.code, outcome.message);
  }
  return current;
}
