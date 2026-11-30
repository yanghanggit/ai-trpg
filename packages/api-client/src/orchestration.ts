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
  | { kind: "player"; actorName: string }
  | { kind: "advanced"; steps: AdvanceStepKind[] };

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
    return { kind: "player", actorName: next.actorName };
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
