/**
 * 回合作业：一条回合一个作业，入队即返回，执行在 HTTP 请求之外。
 *
 * 三个回合层（actor / stage / world 占位）与玩家动作共用一套 payload 契约。
 * actor 与 stage 共用一条 **舞台车道** 的串行键：同一舞台同一时刻只有一个回合在跑，
 * 不同舞台可以并行；world 占位单独一条键。冲突由 `jobs_active_serialization_unique` 兜住。
 * 作业不排队等前一个，冲突直接回 409——「这个车道有回合在跑」是客户端该看见的事实。
 * 死亡收尾另走 `deaths` 队列与按死者的串行键，不和行动回合互斥。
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
  turnActions,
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
import {
  APPEARANCE_JOB,
  APPEARANCE_QUEUE,
  appearanceJobDefinition,
  appearanceSerializationKeyPrefix,
} from "./appearance-jobs";
import {
  DEATH_JOB,
  DEATH_QUEUE,
  deathJobDefinition,
  deathSerializationKeyPrefix,
} from "./death-jobs";
import {
  advanceNpc,
  advanceStage,
  advanceWorldPlaceholder,
  assertExpectedVersion,
  submitPlayerAction,
} from "./play";
import type { LlmServices, TurnServices } from "./services";
import { STORY_QUEUE, storyJobDefinition, storySerializationKeyPrefix } from "./story-jobs";

/** 作业 kind：稳定标识，注册表按它分派，查询与轨迹按它筛。 */
export const TURN_JOB = {
  /** 引擎跑循环的 actor 回合。 */
  actorNpc: "turn.actor.npc",
  /** 玩家接管的 actor 回合：客户端已经决定好了一个动作。 */
  actorPlayer: "turn.actor.player",
  stage: "turn.stage",
  /** 游戏编排里的 world 占位回合：只收轮与记账，不跑模型。 */
  world: "turn.world",
  /** 死亡宣布之后，尸体外观/掉落的独立收尾作业。 */
  death: DEATH_JOB,
  /** 维护性批量重推：一个 actor 一个作业，不接管换装动作的即时外观。 */
  appearance: APPEARANCE_JOB,
} as const;

/** 队列名：回合作业在这里排，worker 按它分流。 */
export const TURN_QUEUE = "turns";

const gameId = z.string().trim().min(1);
const expectedVersion = z.number().int().min(0).optional();

const npcPayload = z.object({ gameId, actorName: z.string().trim().min(1), expectedVersion });
const playerPayload = z
  .object({
    gameId,
    actorName: z.string().trim().min(1),
    ...playerTurnFields,
    expectedVersion,
  })
  .superRefine(requireTurnContent);
const stagePayload = z.object({ gameId, stageRef: z.string().trim().min(1), expectedVersion });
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

/** 显式注册回合作业与死亡收尾作业；worker 不认识未注册的 kind，直接标记失败。 */
export function createTurnJobRegistry(deps: TurnJobDeps): JobRegistry {
  const [npc, player, stage, world] = turnJobDefinitions(deps);
  return new JobRegistry()
    .register(npc)
    .register(player)
    .register(stage)
    .register(world)
    .register(deathJobDefinition(deps))
    .register(appearanceJobDefinition(deps))
    .register(storyJobDefinition(deps));
}

/**
 * 回合车道前缀：一局的所有 actor / stage / world 作业都在它下面。
 *
 * 列表与流式按前缀取一局，具体车道由 `stageTurnSerializationKey` 与
 * `worldTurnSerializationKey` 给出。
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

/** world 收轮前确认没有舞台车道还在跑；键分开后不能让 world 抢在 stage 前面。 */
async function hasActiveStageTurns(db: Database, gameId: string): Promise<boolean> {
  const records = await new JobStore(db).listRecords({
    statuses: ACTIVE_JOB_STATUSES,
    queue: TURN_QUEUE,
    serializationKeyPrefix: `${turnSerializationKeyPrefix(gameId)}stage:`,
    limit: 1,
  });
  return records.length > 0;
}

function turnJobDefinitions(
  deps: TurnJobDeps,
): [
  JobDefinition<z.infer<typeof npcPayload>, TurnJobResult>,
  JobDefinition<z.infer<typeof playerPayload>, TurnJobResult>,
  JobDefinition<z.infer<typeof stagePayload>, TurnJobResult>,
  JobDefinition<z.infer<typeof worldPayload>, TurnJobResult>,
] {
  return [
    defineJob({
      name: TURN_JOB.actorNpc,
      payload: npcPayload,
      run: (payload, context) => runNpcTurn(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.actorPlayer,
      payload: playerPayload,
      run: (payload, context) => runPlayerTurn(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.stage,
      payload: stagePayload,
      run: (payload, context) => runStageTurn(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.world,
      payload: worldPayload,
      run: (payload, context) => runWorldRound(deps, payload, context),
    }),
  ];
}

async function runNpcTurn(
  deps: TurnJobDeps,
  payload: z.infer<typeof npcPayload>,
  context: JobContext,
): Promise<TurnJobResult> {
  const db = deps.db();
  await assertExpectedVersion(db, payload.gameId, payload.expectedVersion);
  const guard = cancelGuard(context);
  // 先开个头，逐轮进度由引擎覆盖。
  await context.reportProgress("planning");
  const { results } = await advanceNpc(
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
  };
}

/**
 * 作业 payload 是拍平的；`turn` 只取那几个字段。
 *
 * 动作一律还原成列表写法：逐个字段抄会把新增的 `actions` 漏在外面（漏过一次，
 * 表现是「本轮没有产生有效行动计划」），而校验与落账都只认列表。
 */
function turnOf(payload: z.infer<typeof playerPayload>): PlayerTurnRequest {
  const actions = turnActions(payload);
  return {
    ...(actions.length === 0 ? {} : { actions: [...actions] }),
    ...(payload.identities === undefined ? {} : { identities: payload.identities }),
    ...(payload.routes === undefined ? {} : { routes: payload.routes }),
  };
}

async function runPlayerTurn(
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
  };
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
 * 窗口内每次模型调用前查信号，调用本身也带着信号，所以在等的那一发会被真正掐断。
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

  const onStep: TurnStepReporter = (step, detail) => {
    if (step === "applying") {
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
  const payload = npcPayload.parse({
    gameId: game.id,
    actorName: actor.name,
    ...versionOf(input.expectedVersion),
  });
  return put(db, TURN_JOB.actorNpc, stageTurnSerializationKey(game.id, stage.id), payload);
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
  return put(db, TURN_JOB.actorPlayer, stageTurnSerializationKey(game.id, stage.id), payload);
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
  return put(db, TURN_JOB.stage, stageTurnSerializationKey(game.id, stage.id), payload);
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
  return put(db, TURN_JOB.world, worldTurnSerializationKey(game.id), payload);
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
  // 一次查询取全（含 result）：列表不该按 id 逐条补一遍。
  // 回合作业按 turn:<game>: 聚合；死亡、外观与故事作业各按自己的前缀查，四类再合并。
  const store = new JobStore(db);
  const common = {
    ...(options.updatedSince === undefined && options.activeOnly !== false
      ? { statuses: ACTIVE_JOB_STATUSES }
      : {}),
    ...(options.updatedSince === undefined ? {} : { updatedSince: options.updatedSince }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  } as const;
  const [turnRecords, deathRecords, appearanceRecords, storyRecords] = await Promise.all([
    store.listRecords({ ...common, serializationKeyPrefix: turnSerializationKeyPrefix(game.id) }),
    store.listRecords({
      ...common,
      queue: DEATH_QUEUE,
      serializationKeyPrefix: deathSerializationKeyPrefix(game.id),
    }),
    store.listRecords({
      ...common,
      queue: APPEARANCE_QUEUE,
      serializationKeyPrefix: appearanceSerializationKeyPrefix(game.id),
    }),
    store.listRecords({
      ...common,
      queue: STORY_QUEUE,
      serializationKeyPrefix: storySerializationKeyPrefix(game.id),
    }),
  ]);
  return [...turnRecords, ...deathRecords, ...appearanceRecords, ...storyRecords]
    .filter((record) => isPayloadOf(record.payload, game.id))
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
    .map((record) => ({
      ...toJobView(record),
      result: (record.result as TurnJobResult | null) ?? null,
    }));
}

/**
 * 跨局看眼下有哪些作业在跑：运维的「作业总览」。
 *
 * 没有 `game_id` 列，所以从 payload 里取游戏 id：作业行本来就把 `gameId` 写在 payload 里，
 * 多扫一遍读它，比为一个运维页面改表便宜。要落列时再看 `serializationKey` 的形态是否要一起变。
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
      records
        .map((record) => gameIdOf(record.payload))
        .filter((gameId): gameId is string => gameId !== undefined),
    ),
  ];
  const refs = await listGameRefsByIds(db, gameIds);
  const byId = new Map(refs.map((ref) => [ref.id, ref]));
  return {
    jobs: records.map((record) => {
      const gameId = gameIdOf(record.payload);
      return {
        game: gameId === undefined ? null : (byId.get(gameId) ?? null),
        job: { ...toJobView(record), result: (record.result as TurnJobResult | null) ?? null },
      };
    }),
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
  if (record === null || !isPayloadOf(record.payload, game.id)) {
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
  if (record === null) {
    return null;
  }
  if (!isPayloadOf(record.payload, game.id)) {
    return null;
  }
  return {
    ...toJobView(record),
    result: (record.result as TurnJobResult | null) ?? null,
  };
}

function isPayloadOf(payload: unknown, gameId: string): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    (payload as { gameId?: unknown }).gameId === gameId
  );
}

/** 作业行指向哪一局：payload 里的 `gameId`；不是对象或没这个字段就当孤儿。 */
function gameIdOf(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }
  const value = (payload as { gameId?: unknown }).gameId;
  return typeof value === "string" && value.length > 0 ? value : undefined;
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
  serializationKey: string,
  payload: Record<string, unknown>,
): Promise<JobSnapshot> {
  try {
    return await new JobStore(db).enqueue({
      kind,
      payload: toJsonValue(payload, `${kind}.payload`),
      queue: TURN_QUEUE,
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
