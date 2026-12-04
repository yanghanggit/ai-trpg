/**
 * 编排：一次推进要走哪几步。
 *
 * 服务器只拥有单层入口与顺位快照，次序刻意留给客户端（`docs/action-order.md`）：
 * 推完一个 actor；只有该回合的结果需要舞台表达时，才推它所在的舞台；
 * 本轮活人计数齐平后推 world 占位回合。遇到玩家席位就停手。
 * world 占位回合只收轮与记账，不运行世界模型。
 * 这份次序是玩家端与管理后台共用的同一份——两边各写一遍，同一条顺位就会走出不同结果。
 *
 * 本模块不认识网络：读状态、读舞台名单、跑一个回合由调用方以 `AdvancePort` 注入，
 * 两个 app 各给自己的实现。
 */

import type { components, paths } from "./schema";
import { isTerminalJob, outcomeOf, type TurnJob, TurnJobFailure } from "./turn-job";

export type ActionOrder = components["schemas"]["ActionOrder"];

/** 一个舞台的在场名单：定位用 id，名字只用来显示。 */
export type StageRoster = components["schemas"]["GameStageMap"]["stages"][number];

/** 行动轮：本轮的进度读数（谁落过账、哪些舞台推过、world 推过没有）。 */
export type ActionOrderRound = components["schemas"]["ActionOrderRound"];

/** 玩家动作的请求体：契约里那份可判别联合，调用方不必再抄一遍。 */
export type PlayerAction = paths["/api/v1/games/{game}/actors/{actor}/actions"]["post"] extends {
  requestBody: { content: { "application/json": infer Body } };
}
  ? Body extends { action: infer Action }
    ? Action
    : never
  : never;

/** 一个回合的请求：调用方只负责把它们排成一次请求。 */
export type TurnRequest =
  | { kind: "npc"; actor: string; expectedVersion?: number }
  | { kind: "player"; actor: string; action: PlayerAction; expectedVersion?: number }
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

/** 一次编排要用到的三件事：读顺位与行动轮、读舞台名单、跑一个回合。 */
export type AdvancePort = {
  readState: Reader<{ order: ActionOrder | null; round: ActionOrderRound | null }>;
  readStageMap: () => Promise<StageRoster[]>;
  runTurn: (request: TurnRequest) => Promise<TurnJob>;
};

export type AdvanceStepKind = "npc" | "stage" | "world";

export type AdvanceResult =
  | { kind: "no-order" }
  | { kind: "idle"; reason: string }
  | { kind: "player"; actorId: string; actorName: string }
  | { kind: "advanced"; steps: AdvanceStepKind[] };

/** 一个舞台这一波要推的角色；一个舞台至多一位。 */
export type WaveActor = {
  actorId: string;
  actorName: string;
  stage: StageRoster;
  position: number;
  turnsTaken: number;
  control: "agent" | "player";
};

/** 一条舞台车道没走成的原因；其余车道仍会继续。 */
export type WaveFailure = {
  actorName: string;
  stageName: string;
  message: string;
};

export type WavePlayer = { actorName: string; stageName: string };

export type AdvanceWaveResult =
  | { kind: "no-order" }
  | { kind: "idle"; reason: string }
  | { kind: "player"; players: WavePlayer[] }
  | { kind: "failed"; failures: WaveFailure[]; players: WavePlayer[] }
  | {
      kind: "advanced";
      actors: string[];
      steps: AdvanceStepKind[];
      failures: WaveFailure[];
      players: WavePlayer[];
    };

/**
 * 这一轮是不是人人都动过：活人计数齐平，且不是全零（那是还没开始）。
 *
 * 与“谁该动”分开：它只回答“本轮是否可以收尾”。world 占位回合用它决定
 * 什么时候记一条 world 账，把行动轮推到下一轮。
 */
export function roundComplete(
  order: { entries: { alive: boolean; turnsTaken: number }[] } | null,
): boolean {
  if (order === null) {
    return false;
  }
  const counts = order.entries.filter((entry) => entry.alive).map((entry) => entry.turnsTaken);
  if (counts.length === 0) {
    return false;
  }
  const first = counts[0] ?? 0;
  return first > 0 && counts.every((count) => count === first);
}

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
export function needsStageOf(job: TurnJob): boolean {
  return job.result?.needsStage ?? true;
}

/**
 * 这一波每个舞台的候选：每个舞台取自己计数最少、名次最靠前的一位，
 * 但只允许全局计数最小的那些。
 *
 * 全局最小值是公平门槛：某个舞台不会因为演员少就连跑几轮，把别的舞台甩在后面。
 * 同一舞台内仍然只取一位——舞台环境需要线性更新。
 */
export function nextActorsByStage(
  order: Pick<ActionOrder, "entries">,
  stages: readonly StageRoster[],
): WaveActor[] {
  const stageOf = new Map<string, StageRoster>();
  for (const stage of stages) {
    for (const actor of stage.actors) {
      stageOf.set(actor.id, stage);
    }
  }
  const staged = order.entries
    .filter((entry) => entry.alive && stageOf.has(entry.actorId))
    .map((entry) => ({ entry, stage: stageOf.get(entry.actorId) as StageRoster }));
  if (staged.length === 0) {
    return [];
  }
  const minTurns = Math.min(...staged.map(({ entry }) => entry.turnsTaken));
  const picked = new Map<string, WaveActor>();
  for (const { entry, stage } of staged) {
    if (entry.turnsTaken > minTurns) {
      continue;
    }
    const existing = picked.get(stage.id);
    const candidate: WaveActor = {
      actorId: entry.actorId,
      actorName: entry.actorName,
      stage,
      position: entry.position,
      turnsTaken: entry.turnsTaken,
      control: entry.control,
    };
    if (
      existing === undefined ||
      candidate.turnsTaken < existing.turnsTaken ||
      (candidate.turnsTaken === existing.turnsTaken && candidate.position < existing.position)
    ) {
      picked.set(stage.id, candidate);
    }
  }
  return [...picked.values()].sort((left, right) => left.position - right.position);
}

/** 视图过期是我们自己簿记的错：重读一次就能继续，不是这一回合的失败。 */
function isStaleView(error: unknown): boolean {
  return error instanceof TurnJobFailure && error.code === "stale_view";
}

/**
 * 本轮齐平且 world 还没推时，补一次 world 占位回合。
 *
 * 返回是否真的推了。占位回合不改世界内容，只把本轮收掉；重复调用不会发生，
 * 因为调用前先看 `round.world`。
 */
async function runWorldIfPending(
  port: AdvancePort,
  state: Awaited<ReturnType<AdvancePort["readState"]>>,
): Promise<boolean> {
  const order = state.order;
  if (order === null || state.round?.world === true || !roundComplete(order)) {
    return false;
  }
  await port.runTurn({ kind: "world", expectedVersion: order.gameVersion });
  return true;
}

/**
 * 推进一步。
 *
 * 先补上一轮欠的 world 收尾；否则推一个 actor，再推**他动手时所在的那个舞台**。
 * 本轮 actor 齐平后在同一拍里补 world 占位。遇到玩家席位就停下，把决定交回界面。
 *
 * 视图过期就重读重算一次：调用方手里那份顺位可能是几秒前的，那是编排的簿记问题，
 * 不该让「推进一步」这个动作莫名其妙地失败。
 */
export async function advanceOnce(
  port: AdvancePort,
  options: { retryOnStale?: boolean } = {},
): Promise<AdvanceResult> {
  try {
    return await advanceStep(port);
  } catch (error) {
    if (options.retryOnStale === false || !isStaleView(error)) {
      throw error;
    }
    return await advanceStep(port);
  }
}

async function advanceStep(port: AdvancePort): Promise<AdvanceResult> {
  const state = await port.readState();
  const order = state.order;
  if (order === null) {
    return { kind: "no-order" };
  }

  // 玩家动作或空回合可能已经把本轮补齐，但没有经过 actor 分支；先补 world。
  if (await runWorldIfPending(port, state)) {
    return { kind: "advanced", steps: ["world"] };
  }

  const next = order.nextActor;
  if (next === null) {
    return { kind: "idle", reason: "顺位没有下一位" };
  }
  if (next.control === "player") {
    return { kind: "player", actorId: next.actorId, actorName: next.actorName };
  }

  // 舞台名单要在这一回合**之前**读：move 会当场落账，推完再读就是他到达的那个舞台了，
  // 而该反应的是「他在哪动的手」（A 的人听到动静、A 的锚点被动过），不是「他到了哪」（B）。
  const stage = stageOfActor(await port.readStageMap(), next.actorId);

  const npcJob = await port.runTurn({
    kind: "npc",
    actor: next.actorName,
    expectedVersion: order.gameVersion,
  });
  const steps: AdvanceStepKind[] = ["npc"];

  if (stage !== undefined && needsStageOf(npcJob)) {
    // 不再带视图版本：上一回合已经改过世界，旧版本必然过期。
    await port.runTurn({ kind: "stage", stage: stage.id, stageName: stage.name });
    steps.push("stage");
  }

  // 本轮刚好齐平：在同一个点击里收轮，不把 world 留给下一次。
  if (await runWorldIfPending(port, await port.readState())) {
    steps.push("world");
  }
  return { kind: "advanced", steps };
}

/**
 * 玩家动作之后的编排：动作已经由玩家提交并落账，这里只补它欠的 stage 与 world。
 *
 * 舞台取**动作之前**所在的那一处：move 已把 actor 送到别处，事后再读就是到达地。
 * 这与 NPC 分支「推他动手时所在的舞台」同一口径。`needsStage` 来自玩家动作作业的结果；
 * 不需要舞台时仍然检查 world 是否该收轮。
 */
export async function advanceAfterPlayer(
  port: AdvancePort,
  stage: { id: string; name: string },
  options: { needsStage?: boolean } = {},
): Promise<AdvanceResult> {
  const steps: AdvanceStepKind[] = [];
  if (options.needsStage ?? true) {
    await port.runTurn({ kind: "stage", stage: stage.id, stageName: stage.name });
    steps.push("stage");
  }
  if (await runWorldIfPending(port, await port.readState())) {
    steps.push("world");
  }
  return { kind: "advanced", steps };
}

type WaveLaneResult = {
  actorName: string;
  stageName: string;
  /** actor 回合本身是否已落账；stage 失败不回滚它。 */
  actorAdvanced: boolean;
  steps: AdvanceStepKind[];
  failure?: string;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 推一个舞台车道：actor，再按结果决定是否补它的 stage。 */
async function runWaveLane(
  port: AdvancePort,
  lane: WaveActor,
  expectedVersion: number,
  retryOnStale: boolean,
): Promise<WaveLaneResult> {
  const base = { actorName: lane.actorName, stageName: lane.stage.name };
  const afterNpc = async (
    job: TurnJob,
  ): Promise<Omit<WaveLaneResult, "actorName" | "stageName">> => {
    const steps: AdvanceStepKind[] = ["npc"];
    if (!needsStageOf(job)) {
      return { actorAdvanced: true, steps };
    }
    try {
      await port.runTurn({
        kind: "stage",
        stage: lane.stage.id,
        stageName: lane.stage.name,
      });
      steps.push("stage");
      return { actorAdvanced: true, steps };
    } catch (error) {
      // actor 已落账；stage 失败只让这条车道带伤返回，不伪装成 actor 没动过。
      return { actorAdvanced: true, steps, failure: messageOf(error) };
    }
  };

  try {
    const job = await port.runTurn({
      kind: "npc",
      actor: lane.actorName,
      expectedVersion,
    });
    return { ...base, ...(await afterNpc(job)) };
  } catch (error) {
    if (!retryOnStale || !isStaleView(error)) {
      return { ...base, actorAdvanced: false, steps: [], failure: messageOf(error) };
    }
    const fresh = await port.readState();
    if (fresh.order === null) {
      return { ...base, actorAdvanced: false, steps: [], failure: messageOf(error) };
    }
    try {
      const job = await port.runTurn({
        kind: "npc",
        actor: lane.actorName,
        expectedVersion: fresh.order.gameVersion,
      });
      return { ...base, ...(await afterNpc(job)) };
    } catch (retry) {
      return { ...base, actorAdvanced: false, steps: [], failure: messageOf(retry) };
    }
  }
}

/**
 * 一波多舞台推进：每个舞台最多一位 actor，各车道并行；全部收完才检查 world。
 *
 * 这是可选的并发入口，`advanceOnce` 仍是单步默认。车道失败互不取消，失败会回到结果里；
 * 有失败时本轮不收 world，留给下一次重试。
 */
export async function advanceWave(
  port: AdvancePort,
  options: { retryOnStale?: boolean } = {},
): Promise<AdvanceWaveResult> {
  const state = await port.readState();
  const order = state.order;
  if (order === null) {
    return { kind: "no-order" };
  }

  if (await runWorldIfPending(port, state)) {
    return { kind: "advanced", actors: [], steps: ["world"], failures: [], players: [] };
  }

  const stages = await port.readStageMap();
  const lanes = nextActorsByStage(order, stages);
  const players = lanes
    .filter((lane) => lane.control === "player")
    .map((lane) => ({ actorName: lane.actorName, stageName: lane.stage.name }));
  const runnable = lanes.filter((lane) => lane.control === "agent");

  if (runnable.length === 0) {
    return players.length > 0
      ? { kind: "player", players }
      : { kind: "idle", reason: "没有可推进的舞台" };
  }

  const results = await Promise.all(
    runnable.map((lane) =>
      runWaveLane(port, lane, order.gameVersion, options.retryOnStale !== false),
    ),
  );
  const failures = results.flatMap((result) =>
    result.failure === undefined
      ? []
      : [{ actorName: result.actorName, stageName: result.stageName, message: result.failure }],
  );
  const actors = results.flatMap((result) => (result.actorAdvanced ? [result.actorName] : []));
  const steps: AdvanceStepKind[] = [];
  if (results.some((result) => result.steps.includes("npc"))) {
    steps.push("npc");
  }
  if (results.some((result) => result.steps.includes("stage"))) {
    steps.push("stage");
  }

  if (failures.length === 0 && (await runWorldIfPending(port, await port.readState()))) {
    steps.push("world");
  }

  if (actors.length === 0) {
    return { kind: "failed", failures, players };
  }
  return { kind: "advanced", actors, steps, failures, players };
}

/**
 * 轮询一个作业直到终态；失败按作业留下的错误码抛出。
 *
 * 与编排放在一起，是因为两边都要它，而它的口径只有一条：入队不等于回合发生过，
 * 结果只认终态。
 */
export async function waitForTurnJob(
  job: TurnJob,
  read: (jobId: string) => Promise<TurnJob>,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<TurnJob> {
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
    throw new TurnJobFailure(outcome.code, outcome.message);
  }
  return current;
}
