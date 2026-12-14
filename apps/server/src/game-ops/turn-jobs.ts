/**
 * 回合作业：一条回合一个作业，入队即返回，执行在 HTTP 请求之外。
 *
 * 三个回合层（actor / stage / world 占位）与玩家动作共用一套 payload 契约。
 * actor 与 stage 共用一条 **舞台车道** 的串行键：同一舞台同一时刻只有一个回合在跑，
 * 不同舞台可以并行；world 占位单独一条键。冲突由 `jobs_active_serialization_unique` 兜住。
 * 作业不排队等前一个，冲突直接回 409——「这个车道有回合在跑」是客户端该看见的事实。
 * 收尾作业另走 `corpses` 队列与按尸体的串行键，不和行动回合互斥。
 * 维护性外观重推走 `appearances` 队列与按 actor 的串行键，同理。
 *
 * 记账与落账仍在原来的 ops 里：作业只是执行载体，入队成功不等于回合发生过。
 */

import { z } from "zod";
import type { Database } from "../db/pool";
import type { TurnStepReporter } from "../game";
import { findActorByName, findStage, GameError, getGameMeta, getGameStateSlice } from "../game";
import { listGameRefsByIds } from "../game/persistence/games";
import {
  type PlayerTurnRequest,
  playerTurnFields,
  requireTurnContent,
} from "../game/player/request";
import {
  ACTIVE_JOB_STATUSES,
  defineJob,
  JobCanceledError,
  type JobContext,
  type JobDefinition,
  type JobProgress,
  JobRegistry,
  JobSerializationConflictError,
  type JobSnapshot,
  JobStore,
  toJsonValue,
} from "../jobs";
import { ChatCompletionRequest, type ChatCompletionService } from "../llm";
import { APPEARANCE_JOB, appearanceJobDefinition } from "./appearance-jobs";
import { CORPSE_JOB, corpseJobDefinition } from "./deaths";
import {
  advanceAgentTurns,
  advanceStage,
  advanceWorldPlaceholder,
  assertExpectedVersion,
  passTurn,
  submitPlayerAction,
} from "./play";
import type { LlmServices, TurnServices } from "./services";
import { storyJobDefinition } from "./story-jobs";

/** 作业 kind：稳定标识，注册表按它分派，查询与轨迹按它筛。 */
export const TURN_JOB = {
  /** 引擎跑循环的 actor 回合。 */
  actorAgent: "turn.actor.agent",
  /** 玩家接管的 actor 回合：客户端已经决定好了一个动作。 */
  actorPlayer: "turn.actor.player",
  stage: "turn.stage",
  /** 空回合：轮到过但没有动作落账；它仍然要模型。 */
  pass: "turn.pass",
  /** 游戏编排里的 world 占位回合：只收轮与记账，不跑模型。 */
  world: "turn.world",
  /** 死亡宣布之后，尸体外观/掉落的独立收尾作业。 */
  corpse: CORPSE_JOB,
  /** 维护性批量重推：一个 actor 一个作业，不接管换装动作的即时外观。 */
  appearance: APPEARANCE_JOB,
} as const;

/** 队列名：回合作业在这里排，worker 按它分流。 */
export const TURN_QUEUE = "turns";

const gameId = z.string().trim().min(1);
const expectedVersion = z.number().int().min(0).optional();

const agentPayload = z.object({ gameId, actorName: z.string().trim().min(1), expectedVersion });
const playerPayload = z
  .object({
    gameId,
    actorName: z.string().trim().min(1),
    ...playerTurnFields,
    expectedVersion,
  })
  .superRefine(requireTurnContent);
const stagePayload = z.object({ gameId, stageRef: z.string().trim().min(1), expectedVersion });
const passPayload = z.object({
  gameId,
  actorNames: z.array(z.string().trim().min(1)).min(1),
});
const worldPayload = z.object({ gameId, expectedVersion });

/** 作业结果只放摘要：活状态与事件流由客户端重读，不塞进作业行。 */
export type TurnJobResult = {
  ok: boolean;
  /** 回合结束时公共事件流里最大的序号；没有事件时为 0。 */
  messageCursor?: number;
  /** 这一回合实际落账的动作种类，供调用方核对。 */
  actions?: string[];
  /** actor / player 回合之后是否还需要补一个舞台回合；其他作业层不填。 */
  needsStage?: boolean;
  /** 需要舞台回合时推哪一处；省略为出处。 */
  stage?: { id: string; name: string };
  /**
   * 推理 loop 是否走到了终结工具。
   * 没走到也照常落账，只是落的是最后一次写入——这一位留着让控制面能看见。
   */
  loopSuccess?: boolean;
  /**
   * 这一回合的台词被审核挡下了：`actions` 里已经没有它们，其余动作照常落账。
   *
   * 只有玩家回合会填。整个回合都是台词时作业直接失败（422/503），不走这里。
   */
  dialogueBlocked?: {
    reason: string;
    categories: string[];
    failureKind?: string;
    auditId?: string;
  };
  /**
   * 落账成功，但结算后的增量没做完：缺的是哪一段、为什么。
   *
   * 这些段不回滚、不重试，也不写公共事件流——补账走维护入口。带上它是为了让客户端
   * 与运维知道「这一回合成了，但世界还缺一角」，而不是只留一行日志。
   */
  incomplete?: {
    /** 外观重算没做成的原因。 */
    appearance?: string;
    /** 死亡登记没跑起来的原因（名单这一步）。 */
    death?: string;
  };
  /** 故事总结落在哪个文件（相对仓库根）；只有 `game.story` 填。 */
  path?: string;
  /** 故事总结跑了几轮推理；只有 `game.story` 填。 */
  rounds?: number;
  /** 故事总结读了几份记忆；只有 `game.story` 填。 */
  memoriesRead?: number;
  /** 故事总结读过事件流没有；只有 `game.story` 填。 */
  eventsRead?: boolean;
};

export type TurnJobDeps = {
  db: () => Database;
  /** 每个作业取一次：worker 常驻，服务实例由调用方持有。 */
  services: () => TurnServices;
};

/** 显式注册回合作业与收尾作业；worker 不认识未注册的 kind，直接标记失败。 */
export function createTurnJobRegistry(deps: TurnJobDeps): JobRegistry {
  const [agent, player, stage, pass, world] = turnJobDefinitions(deps);
  return new JobRegistry()
    .register(agent)
    .register(player)
    .register(stage)
    .register(pass)
    .register(world)
    .register(corpseJobDefinition(deps))
    .register(appearanceJobDefinition(deps))
    .register(storyJobDefinition(deps));
}

/**
 * 回合车道前缀：一局的所有 actor / stage / world 作业都在它下面。
 *
 * 按局查走 `game_id` 列；前缀只用来拼车道键，谁在车道上由 `kind` 说。
 */
export function turnSerializationKeyPrefix(gameId: string): string {
  return `turn:${gameId}:`;
}

/**
 * 舞台车道：同一舞台的 actor 与 stage 回合共用一把锁。
 *
 * 不同舞台的键不同，因此可以并行；同一舞台仍然一次只跑一个，避免两个角色同时
 * 读同一份环境又各自落账。
 */
export function stageTurnSerializationKey(gameId: string, stageId: string): string {
  return `${turnSerializationKeyPrefix(gameId)}stage:${stageId}`;
}

/** world 收尾单独一条车道；它是否该跑仍由编排的读数决定，键只防重复。 */
export function worldTurnSerializationKey(gameId: string): string {
  return `${turnSerializationKeyPrefix(gameId)}world`;
}

/**
 * 每个 kind 走哪条锁：`stage` 与同舞台的回合共用一把，`world` 独占一条，
 * `null` 表示它排在自己的队列里、不占回合车道。
 *
 * `satisfies` 让「新增 kind 却没选车道」在编译期就失败——车道归属只有这一份。
 */
const JOB_LANES = {
  [TURN_JOB.actorAgent]: "stage",
  [TURN_JOB.actorPlayer]: "stage",
  [TURN_JOB.stage]: "stage",
  [TURN_JOB.pass]: "stage",
  [TURN_JOB.world]: "world",
  [TURN_JOB.corpse]: null,
  [TURN_JOB.appearance]: null,
} as const satisfies Record<(typeof TURN_JOB)[keyof typeof TURN_JOB], "stage" | "world" | null>;

/** 走舞台车道的 kind。 */
const STAGE_LANE_KINDS = Object.entries(JOB_LANES)
  .filter(([, lane]) => lane === "stage")
  .map(([kind]) => kind);

/** world 收轮前确认没有舞台车道还在跑；车道分开后不能让 world 抢在 stage 前面。 */
async function hasActiveStageTurns(db: Database, gameId: string): Promise<boolean> {
  const records = await new JobStore(db).listRecords({
    statuses: ACTIVE_JOB_STATUSES,
    queue: TURN_QUEUE,
    gameId,
    kinds: STAGE_LANE_KINDS,
    limit: 1,
  });
  return records.length > 0;
}

function turnJobDefinitions(
  deps: TurnJobDeps,
): [
  JobDefinition<z.infer<typeof agentPayload>, TurnJobResult>,
  JobDefinition<z.infer<typeof playerPayload>, TurnJobResult>,
  JobDefinition<z.infer<typeof stagePayload>, TurnJobResult>,
  JobDefinition<z.infer<typeof passPayload>, TurnJobResult>,
  JobDefinition<z.infer<typeof worldPayload>, TurnJobResult>,
] {
  return [
    defineJob({
      name: TURN_JOB.actorAgent,
      payload: agentPayload,
      run: (payload, context) => runAgentTurnJob(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.actorPlayer,
      payload: playerPayload,
      run: (payload, context) => runPlayerTurnJob(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.stage,
      payload: stagePayload,
      run: (payload, context) => runStageTurn(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.pass,
      payload: passPayload,
      run: (payload, context) => runPassTurnJob(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.world,
      payload: worldPayload,
      run: (payload, context) => runWorldRound(deps, payload, context),
    }),
  ];
}

async function runAgentTurnJob(
  deps: TurnJobDeps,
  payload: z.infer<typeof agentPayload>,
  context: JobContext,
): Promise<TurnJobResult> {
  const db = deps.db();
  await assertExpectedVersion(db, payload.gameId, payload.expectedVersion);
  const guard = cancelGuard(context);
  // 先开个头，逐轮进度由引擎覆盖。
  await context.reportProgress("planning");
  const { results } = await advanceAgentTurns(
    db,
    payload.gameId,
    { actors: [payload.actorName] },
    guard.services({ ...deps.services(), deathDispatch: "job" }),
  );
  const result = results[0];
  if (result === undefined) {
    throw new GameError("invalid_state", `回合没有产出: ${payload.actorName}`);
  }
  return {
    ok: result.ok,
    messageCursor: result.messageCursor,
    actions: result.plan?.actions.map((action) => action.kind) ?? [],
    needsStage: result.needsStage,
    ...(result.stage === undefined ? {} : { stage: result.stage }),
    loopSuccess: result.loopSuccess,
    ...incompleteOf(result),
  };
}

/**
 * 作业 payload 是拍平的；`turn` 只取那几个字段。
 */
function turnOf(payload: z.infer<typeof playerPayload>): PlayerTurnRequest {
  const actions = payload.actions ?? [];
  return {
    ...(actions.length === 0 ? {} : { actions: [...actions] }),
    ...(payload.identities === undefined ? {} : { identities: payload.identities }),
    ...(payload.routes === undefined ? {} : { routes: payload.routes }),
  };
}

async function runPlayerTurnJob(
  deps: TurnJobDeps,
  payload: z.infer<typeof playerPayload>,
  context: JobContext,
): Promise<TurnJobResult> {
  const db = deps.db();
  await assertExpectedVersion(db, payload.gameId, payload.expectedVersion);
  const guard = cancelGuard(context);
  // 玩家回合没有「出计划」这一步；台词审核仍在窗口内，落账时才关窗。
  await context.reportProgress("applying");
  guard.throwIfCanceled();
  const output = await submitPlayerAction(
    db,
    payload.gameId,
    payload.actorName,
    turnOf(payload),
    guard.services({ ...deps.services(), deathDispatch: "job" }),
  );
  return {
    ok: true,
    messageCursor: output.messageCursor,
    actions: output.plan?.actions.map((action) => action.kind) ?? [],
    needsStage: output.needsStage,
    ...(output.stage === undefined ? {} : { stage: output.stage }),
    ...(output.dialogueBlocked === undefined
      ? {}
      : {
          dialogueBlocked: {
            ...output.dialogueBlocked,
            categories: [...output.dialogueBlocked.categories],
          },
        }),
    ...incompleteOf(output),
  };
}

/** 结算后增量的缺口：有才带，没有时结果里不出现这一格。 */
function incompleteOf(output: { appearanceError?: string; deathError?: string }): {
  incomplete?: NonNullable<TurnJobResult["incomplete"]>;
} {
  const incomplete = {
    ...(output.appearanceError === undefined ? {} : { appearance: output.appearanceError }),
    ...(output.deathError === undefined ? {} : { death: output.deathError }),
  };
  return Object.keys(incomplete).length === 0 ? {} : { incomplete };
}

async function runStageTurn(
  deps: TurnJobDeps,
  payload: z.infer<typeof stagePayload>,
  context: JobContext,
): Promise<TurnJobResult> {
  const db = deps.db();
  await assertExpectedVersion(db, payload.gameId, payload.expectedVersion);
  const guard = cancelGuard(context);
  await context.reportProgress("planning");
  const { results } = await advanceStage(
    db,
    payload.gameId,
    { stages: [payload.stageRef] },
    guard.llm(llmServicesOf(deps.services())),
  );
  const result = results[0];
  if (result === undefined) {
    throw new GameError("invalid_state", `舞台回合没有产出: ${payload.stageRef}`);
  }
  return { ok: result.ok, messageCursor: result.messageCursor, loopSuccess: result.loopSuccess };
}

async function runPassTurnJob(
  deps: TurnJobDeps,
  payload: z.infer<typeof passPayload>,
  context: JobContext,
): Promise<TurnJobResult> {
  await context.reportProgress("finalizing");
  await passTurn(
    deps.db(),
    payload.gameId,
    { actors: payload.actorNames },
    { ...deps.services(), deathDispatch: "job" },
  );
  return { ok: true, actions: [] };
}

/**
 * world 占位回合：编排仍然入队，但执行只做收轮与记账。
 *
 * 真实 world 仲裁走 `agent-game turn world`；这里刻意不取模型服务，避免
 * “保留台阶”又被误当成世界会自己推进。
 */
async function runWorldRound(
  deps: TurnJobDeps,
  payload: z.infer<typeof worldPayload>,
  context: JobContext,
): Promise<TurnJobResult> {
  const db = deps.db();
  await assertExpectedVersion(db, payload.gameId, payload.expectedVersion);
  if (await hasActiveStageTurns(db, payload.gameId)) {
    throw new GameError("invalid_state", "舞台车道还有回合在跑，不能先收 world");
  }
  await context.reportProgress("applying");
  const result = await advanceWorldPlaceholder(db, payload.gameId);
  const logger = deps.services().logger;
  logger?.info("world 回合占位：模型未运行，仅收轮与记账", {
    gameId: payload.gameId,
    skipped: result.skipped,
  });
  return { ok: result.ok, messageCursor: result.messageCursor };
}

/**
 * 取消守卫：可撤窗口到落账开始为止（`onStep("applying")` 关窗）。
 *
 * 窗口内每次模型调用前查信号，调用本身也带着信号，所以在等的那一发会被真正掐断；
 * 关窗那一刻直接问一次库，免得轮询间隔把最后一秒的取消吞掉。
 * 关窗后不再中断调用——增量推理在写事务之后，那里抛错会让已落账的回合看起来像失败。
 */
type CancelGuard = {
  services: (services: TurnServices) => TurnServices;
  llm: (services: LlmServices) => LlmServices;
  /** 落账前再查一次：被撤了就抛，不带着旧决定往下走。 */
  throwIfCanceled: () => void;
};

function cancelGuard(context: JobContext): CancelGuard {
  let cancelable = true;

  /** 窗口内的取消检查：被撤了就抛，原因就是信号的 `reason`。 */
  const throwIfCanceled = (): void => {
    if (!cancelable || !context.signal.aborted) {
      return;
    }
    throw context.signal.reason instanceof Error ? context.signal.reason : new JobCanceledError();
  };

  const wrap = (service: ChatCompletionService): ChatCompletionService => ({
    async complete(request) {
      if (!cancelable) {
        return service.complete(request);
      }
      throwIfCanceled();
      return service.complete(new ChatCompletionRequest({ ...request, signal: context.signal }));
    },
  });

  const onStep: TurnStepReporter = async (step, detail) => {
    if (step === "applying") {
      // 关窗点：问一次库再关，否则「落账前刚点下的取消」会被轮询间隔吃掉。
      await context.checkCancel();
      throwIfCanceled();
      cancelable = false;
    }
    void context.reportProgress(step, detail);
  };

  return {
    services: (services) => ({
      ...services,
      service: wrap(services.service),
      inferenceService: wrap(services.inferenceService),
      onStep,
    }),
    llm: (services) => ({ ...services, service: wrap(services.service), onStep }),
    throwIfCanceled,
  };
}

/** 舞台回合只要一份 service：它的计划与落账都不跑增量推理。 */
function llmServicesOf(services: TurnServices): LlmServices {
  return {
    service: services.service,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
  };
}

// ---------------------------------------------------------------- 入队与读取

export type ActorTurnInput = { actor: string; expectedVersion?: number };
export type PlayerTurnInput = {
  actor: string;
  turn: PlayerTurnRequest;
  expectedVersion?: number;
};
export type StageTurnInput = { stage: string; expectedVersion?: number };

/** 入队一次 actor 回合；返回作业快照，执行结果由调用方轮询。 */
export async function enqueueActorTurn(
  db: Database,
  gameRef: string,
  input: ActorTurnInput,
): Promise<JobSnapshot> {
  const game = await requireActiveGame(db, gameRef);
  const state = await getGameStateSlice(db, game.id);
  const { actor, stage } = findActorByName(state, input.actor);
  const payload = agentPayload.parse({
    gameId: game.id,
    actorName: actor.name,
    ...versionOf(input.expectedVersion),
  });
  return put(
    db,
    TURN_JOB.actorAgent,
    game.id,
    stageTurnSerializationKey(game.id, stage.id),
    payload,
  );
}

/** 入队一个玩家动作；它同样是一个回合，账由执行端写。 */
export async function enqueuePlayerTurn(
  db: Database,
  gameRef: string,
  input: PlayerTurnInput,
): Promise<JobSnapshot> {
  const game = await requireActiveGame(db, gameRef);
  const state = await getGameStateSlice(db, game.id);
  const { actor, stage } = findActorByName(state, input.actor);
  const payload = playerPayload.parse({
    gameId: game.id,
    actorName: actor.name,
    ...input.turn,
    ...versionOf(input.expectedVersion),
  });
  return put(
    db,
    TURN_JOB.actorPlayer,
    game.id,
    stageTurnSerializationKey(game.id, stage.id),
    payload,
  );
}

export async function enqueueStageTurn(
  db: Database,
  gameRef: string,
  input: StageTurnInput,
): Promise<JobSnapshot> {
  const game = await requireActiveGame(db, gameRef);
  const state = await getGameStateSlice(db, game.id);
  const stage = findStage(state, input.stage);
  const payload = stagePayload.parse({
    gameId: game.id,
    stageRef: stage.id,
    ...versionOf(input.expectedVersion),
  });
  return put(db, TURN_JOB.stage, game.id, stageTurnSerializationKey(game.id, stage.id), payload);
}

/**
 * 入队空回合：一个舞台一个作业。
 *
 * 返回的作业与入队顺序无关；调用方要等它们跑完再读状态。
 */
export async function enqueuePassTurn(
  db: Database,
  gameRef: string,
  actors: readonly string[],
): Promise<JobSnapshot[]> {
  const game = await requireActiveGame(db, gameRef);
  const state = await getGameStateSlice(db, game.id);
  const byStage = new Map<string, string[]>();
  for (const name of new Set(actors)) {
    const { actor, stage } = findActorByName(state, name);
    byStage.set(stage.id, [...(byStage.get(stage.id) ?? []), actor.name]);
  }
  const jobs: JobSnapshot[] = [];
  for (const [stageId, actorNames] of byStage) {
    const payload = passPayload.parse({ gameId: game.id, actorNames });
    jobs.push(
      await put(db, TURN_JOB.pass, game.id, stageTurnSerializationKey(game.id, stageId), payload),
    );
  }
  return jobs;
}

export type WorldTurnInput = { expectedVersion?: number };

/** 入队一次 world 占位回合；它只收轮，不跑世界模型。 */
export async function enqueueWorldTurn(
  db: Database,
  gameRef: string,
  input: WorldTurnInput,
): Promise<JobSnapshot> {
  const game = await requireActiveGame(db, gameRef);
  const payload = worldPayload.parse({
    gameId: game.id,
    ...versionOf(input.expectedVersion),
  });
  return put(db, TURN_JOB.world, game.id, worldTurnSerializationKey(game.id), payload);
}

/**
 * 一条作业的对外视图：状态、失败原因与结果摘要；不暴露 payload 与租约字段。
 *
 * 时间在这一层就转成 ISO 字符串，与其它投影（行动顺位、事件流）同一口径：
 * 客户端拿到的 JSON 不该出现只在服务端成立的 `Date`。
 */
export type TurnJobView = {
  jobId: string;
  kind: string;
  queue: string;
  status: JobSnapshot["status"];
  serializationKey: string | null;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  errorCode: string | null;
  /** 执行中的阶段：`planning` / `applying` / `finalizing`，没上报过为 null。 */
  progress: JobProgress | null;
  /** 是否已收到取消请求：执行中的作业会在下一个检查点停下。 */
  cancelRequested: boolean;
  runAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  result: TurnJobResult | null;
};

/** 刚入队的作业还没有结果；形状统一成「带 result」的视图，客户端只认一种。 */
export function toJobView(snapshot: JobSnapshot): TurnJobView {
  return {
    jobId: snapshot.jobId,
    kind: snapshot.kind,
    queue: snapshot.queue,
    status: snapshot.status,
    serializationKey: snapshot.serializationKey,
    attempts: snapshot.attempts,
    maxAttempts: snapshot.maxAttempts,
    error: snapshot.error,
    errorCode: snapshot.errorCode,
    progress: snapshot.progress,
    cancelRequested: snapshot.cancelRequested,
    runAt: snapshot.runAt.toISOString(),
    startedAt: snapshot.startedAt === null ? null : snapshot.startedAt.toISOString(),
    finishedAt: snapshot.finishedAt === null ? null : snapshot.finishedAt.toISOString(),
    createdAt: snapshot.createdAt.toISOString(),
    updatedAt: snapshot.updatedAt.toISOString(),
    result: null,
  };
}

/**
 * 列这一局的作业。
 *
 * 默认只列活跃的（`pending` / `running`）：客户端重载后要问的是「现在有没有回合在跑」，
 * 而不是翻历史。带 `updatedSince` 时改为「这一局自那个时刻之后变过的作业」，终态也在内——
 * 流式推送断线重连后就是靠它补上错过的终态。
 */
export type TurnJobListOptions = {
  /** false 时连历史一起列；默认只列活跃的。 */
  activeOnly?: boolean;
  /** 只列更新时间晚于它的作业。 */
  updatedSince?: Date;
  limit?: number;
};

export async function listTurnJobs(
  db: Database,
  gameRef: string,
  options: TurnJobListOptions = {},
): Promise<TurnJobView[]> {
  const game = await getGameMeta(db, gameRef);
  // 一次查询取全（含 result）：列表不该按 id 逐条补一遍；跨 kind 的合并交给 SQL。
  const records = await new JobStore(db).listRecords({
    gameId: game.id,
    ...(options.updatedSince === undefined && options.activeOnly !== false
      ? { statuses: ACTIVE_JOB_STATUSES }
      : {}),
    ...(options.updatedSince === undefined ? {} : { updatedSince: options.updatedSince }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    orderBy: "updatedAt",
  });
  return records.map((record) => ({
    ...toJobView(record),
    result: (record.result as TurnJobResult | null) ?? null,
  }));
}

/**
 * 跨局看眼下有哪些作业在跑：运维的「作业总览」。
 *
 * 归属读 `game_id` 列，不再从 payload 反推；局已被删的行照旧出现，`game` 为 null。
 */
export type JobOverviewEntry = {
  /** 这一局；行还在但局已删时为 null（孤儿作业）。 */
  game: { id: string; slug: string; name: string } | null;
  job: TurnJobView;
};

export async function listActiveJobsOp(
  db: Database,
  options: { limit?: number } = {},
): Promise<{ jobs: JobOverviewEntry[] }> {
  const records = await new JobStore(db).listRecords({
    statuses: ACTIVE_JOB_STATUSES,
    limit: options.limit ?? 100,
  });
  const gameIds = [
    ...new Set(
      records.map((record) => record.gameId).filter((gameId): gameId is string => gameId !== null),
    ),
  ];
  const refs = await listGameRefsByIds(db, gameIds);
  const byId = new Map(refs.map((ref) => [ref.id, ref]));
  return {
    jobs: records.map((record) => ({
      game: record.gameId === null ? null : (byId.get(record.gameId) ?? null),
      job: { ...toJobView(record), result: (record.result as TurnJobResult | null) ?? null },
    })),
  };
}

export type CancelTurnJobOutcome =
  | { ok: true; outcome: "canceled" | "requested"; job: TurnJobView }
  | { ok: false; reason: "not_found" | "finished" };

/**
 * 取消一个回合：排队中的当场撤成 `canceled`；执行中的只置 `cancelRequested`，
 * 等 worker 在落账开始前停下。已经进写事务的会跑完，以 `succeeded` 收尾。
 */
export async function cancelTurnJob(
  db: Database,
  gameRef: string,
  jobId: string,
): Promise<CancelTurnJobOutcome> {
  const game = await getGameMeta(db, gameRef);
  const store = new JobStore(db);
  const record = await store.getRecord(jobId);
  if (record === null || record.gameId !== game.id) {
    return { ok: false, reason: "not_found" };
  }
  const requested = await store.requestCancel(jobId);
  if (requested === null) {
    return { ok: false, reason: "finished" };
  }
  return {
    ok: true,
    outcome: requested.outcome,
    job: { ...toJobView(requested.job), result: null },
  };
}

/** 按 id 读作业；只认属于这一局的那些，别局的 id 一律当不存在。 */
export async function readTurnJob(
  db: Database,
  gameRef: string,
  jobId: string,
): Promise<TurnJobView | null> {
  const game = await getGameMeta(db, gameRef);
  const record = await new JobStore(db).getRecord(jobId);
  if (record === null || record.gameId !== game.id) {
    return null;
  }
  return {
    ...toJobView(record),
    result: (record.result as TurnJobResult | null) ?? null,
  };
}

async function requireActiveGame(db: Database, gameRef: string) {
  const game = await getGameMeta(db, gameRef);
  if (game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${game.status}`);
  }
  return game;
}

/** 序列化并落一行作业；`maxAttempts` 固定 1——回合不自动重试，重试归客户端。 */
async function put(
  db: Database,
  kind: string,
  gameId: string,
  serializationKey: string,
  payload: Record<string, unknown>,
): Promise<JobSnapshot> {
  try {
    return await new JobStore(db).enqueue({
      kind,
      payload: toJsonValue(payload, `${kind}.payload`),
      queue: TURN_QUEUE,
      gameId,
      serializationKey,
      maxAttempts: 1,
    });
  } catch (error) {
    // 串行键被占：这个车道已经有回合在跑。对客户端是「稍后再入队」，不是 500。
    if (error instanceof JobSerializationConflictError) {
      throw new GameError(
        "invalid_state",
        `这个车道已有回合在跑，等它结束后再入队${error.existingJobId ? `: ${error.existingJobId}` : ""}`,
      );
    }
    throw error;
  }
}

function versionOf(expectedVersion: number | undefined): { expectedVersion?: number } {
  return expectedVersion === undefined ? {} : { expectedVersion };
}
