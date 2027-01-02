/**
 * 回合作业：一条回合一个作业，入队即返回，执行在 HTTP 请求之外。
 *
 * 注册在 `jobs.ts`；这里只有回合这一层的定义、车道键与入队入口。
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
import { findActorByName } from "../game/actor-state/locate";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import type { TurnStepReporter } from "../game/kernel/game-state";
import { getGameMeta } from "../game/persistence/games";
import {
  type PlayerTurnRequest,
  playerTurnFields,
  requireTurnContent,
} from "../game/player/request";
import { findStage } from "../game/stage-state/locate";
import { JobSerializationConflictError } from "../jobs/errors";
import { toJsonValue } from "../jobs/json";
import { defineJob } from "../jobs/registry";
import { JobStore } from "../jobs/store";
import {
  ACTIVE_JOB_STATUSES,
  type JobContext,
  type JobDefinition,
  type JobSnapshot,
} from "../jobs/types";
import { APPEARANCE_JOB } from "./appearance-jobs";
import { cancelWindow } from "./cancel";
import { CORPSE_JOB } from "./corpse-jobs";
import { type GameJobDeps, incompleteOf, type JobResult } from "./jobs";
import { PLAN_JOB } from "./plan-kinds";
import {
  advanceAgentTurns,
  advanceStage,
  advanceWorldPlaceholder,
  assertEmptyTurnTargets,
  assertExpectedVersion,
  emptyTurn,
  submitPlayerAction,
} from "./play";
import type { LlmServices, TurnServices } from "./services";

/** 作业 kind：稳定标识，注册表按它分派，查询与轨迹按它筛。 */
export const TURN_JOB = {
  /** 引擎跑循环的 actor 回合。 */
  actorAgent: "turn.actor.agent",
  /** 玩家接管的 actor 回合：客户端已经决定好了一个动作。 */
  actorPlayer: "turn.actor.player",
  stage: "turn.stage",
  /** 空回合：轮到过但没有动作落账；落账后仍可能调模型。 */
  empty: "turn.empty",
  /** 游戏编排里的 world 占位回合：只收轮与记账，不跑模型。 */
  world: "turn.world",
  /** 死亡宣布之后，尸体外观/掉落的独立收尾作业。 */
  corpse: CORPSE_JOB,
  /** 维护性批量重推：一个 actor 一个作业，不接管换装动作的即时外观。 */
  appearance: APPEARANCE_JOB,
} as const;

/** 队列名：回合在这里排，worker 按它分流。 */
export const TURN_QUEUE = "turns";

const gameId = z.string().trim().min(1);
const expectedVersion = z.number().int().min(0).optional();

const agentPayload = z.object({
  gameId,
  actorName: z.string().trim().min(1),
  expectedVersion,
  hint: z.string().trim().min(1).optional(),
});
const playerPayload = z
  .object({
    gameId,
    actorName: z.string().trim().min(1),
    ...playerTurnFields,
    expectedVersion,
  })
  .superRefine(requireTurnContent);
const stagePayload = z.object({ gameId, stageRef: z.string().trim().min(1), expectedVersion });
const emptyPayload = z.object({
  gameId,
  actorNames: z.array(z.string().trim().min(1)).min(1),
  expectedVersion,
});
const worldPayload = z.object({ gameId, expectedVersion });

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

/** world 占位回合单独一条车道；它是否该跑仍由编排的读数决定，键只防重复。 */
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
  [TURN_JOB.empty]: "stage",
  [TURN_JOB.world]: "world",
  [TURN_JOB.corpse]: null,
  [TURN_JOB.appearance]: null,
} as const satisfies Record<(typeof TURN_JOB)[keyof typeof TURN_JOB], "stage" | "world" | null>;

/** 走舞台车道的 kind。 */
const STAGE_LANE_KINDS = [
  ...Object.entries(JOB_LANES)
    .filter(([, lane]) => lane === "stage")
    .map(([kind]) => kind),
  PLAN_JOB.execute,
];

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

/** 五个回合层的定义，交给 `jobs.ts` 统一注册。 */
export function turnJobDefinitions(
  deps: GameJobDeps,
): [
  JobDefinition<z.infer<typeof agentPayload>, JobResult>,
  JobDefinition<z.infer<typeof playerPayload>, JobResult>,
  JobDefinition<z.infer<typeof stagePayload>, JobResult>,
  JobDefinition<z.infer<typeof emptyPayload>, JobResult>,
  JobDefinition<z.infer<typeof worldPayload>, JobResult>,
] {
  return [
    defineJob({
      name: TURN_JOB.actorAgent,
      queue: TURN_QUEUE,
      payload: agentPayload,
      run: (payload, context) => runAgentTurnJob(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.actorPlayer,
      queue: TURN_QUEUE,
      payload: playerPayload,
      run: (payload, context) => runPlayerTurnJob(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.stage,
      queue: TURN_QUEUE,
      payload: stagePayload,
      run: (payload, context) => runStageTurn(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.empty,
      queue: TURN_QUEUE,
      payload: emptyPayload,
      run: (payload, context) => runEmptyTurnJob(deps, payload, context),
    }),
    defineJob({
      name: TURN_JOB.world,
      queue: TURN_QUEUE,
      payload: worldPayload,
      run: (payload, context) => runWorldRound(deps, payload, context),
    }),
  ];
}

async function runAgentTurnJob(
  deps: GameJobDeps,
  payload: z.infer<typeof agentPayload>,
  context: JobContext,
): Promise<JobResult> {
  const db = deps.db();
  await assertExpectedVersion(db, payload.gameId, payload.expectedVersion);
  const guard = cancelGuard(context);
  // 先开个头，逐轮进度由引擎覆盖。
  await context.reportProgress("planning");
  const { results } = await advanceAgentTurns(
    db,
    payload.gameId,
    {
      actors: [payload.actorName],
      ...(payload.hint === undefined ? {} : { hint: payload.hint }),
    },
    guard.services({ ...deps.services(), deathDispatch: "job" }),
  );
  const result = results[0];
  if (result === undefined) {
    throw new GameError("invalid_state", `回合没有产出: ${payload.actorName}`);
  }
  return {
    ok: result.ok,
    messageCursor: result.messageCursor,
    actions: result.ok ? result.plan.actions.map((action) => action.kind) : [],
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
  return actions.length === 0 ? {} : { actions: [...actions] };
}

async function runPlayerTurnJob(
  deps: GameJobDeps,
  payload: z.infer<typeof playerPayload>,
  context: JobContext,
): Promise<JobResult> {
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
    actions: output.plan.actions.map((action) => action.kind),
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

async function runStageTurn(
  deps: GameJobDeps,
  payload: z.infer<typeof stagePayload>,
  context: JobContext,
): Promise<JobResult> {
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

async function runEmptyTurnJob(
  deps: GameJobDeps,
  payload: z.infer<typeof emptyPayload>,
  context: JobContext,
): Promise<JobResult> {
  await assertExpectedVersion(deps.db(), payload.gameId, payload.expectedVersion);
  await context.reportProgress("finalizing");
  const output = await emptyTurn(
    deps.db(),
    payload.gameId,
    { actors: payload.actorNames },
    { ...deps.services(), deathDispatch: "job" },
  );
  const hit = output.results.find((result) => result.needsStage);
  const join = (pick: (result: (typeof output.results)[number]) => string | undefined) => {
    const reasons = output.results
      .map(pick)
      .filter((reason): reason is string => reason !== undefined);
    return reasons.length === 0 ? undefined : reasons.join("；");
  };
  const statusEffectsError = join((result) => result.statusEffectsError);
  const statusEffectSettlementError = join((result) => result.statusEffectSettlementError);
  return {
    ok: true,
    actions: [],
    needsStage: hit !== undefined,
    ...(hit?.stage === undefined ? {} : { stage: hit.stage }),
    ...incompleteOf({
      ...(statusEffectsError === undefined ? {} : { statusEffectsError }),
      ...(statusEffectSettlementError === undefined ? {} : { statusEffectSettlementError }),
    }),
  };
}

/**
 * world 占位回合：编排仍然入队，但执行只做收轮与记账。
 *
 * 真实 world 仲裁走 `agent-game turn world`；这里刻意不取模型服务，避免
 * “保留台阶”又被误当成世界会自己推进。
 */
async function runWorldRound(
  deps: GameJobDeps,
  payload: z.infer<typeof worldPayload>,
  context: JobContext,
): Promise<JobResult> {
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

/** 回合的取消窗口：`onStep("applying")` 关窗，关窗之后不再中断调用。 */
export type CancelGuard = {
  services: (services: TurnServices) => TurnServices;
  llm: (services: LlmServices) => LlmServices;
  /** 落账前再查一次：被撤了就抛，不带着旧决定往下走。 */
  throwIfCanceled: () => void;
};

export function cancelGuard(context: JobContext): CancelGuard {
  const window = cancelWindow(context);

  const onStep: TurnStepReporter = async (step, detail) => {
    if (step === "applying") {
      await window.recheck();
      window.throwIfCanceled();
      window.close();
    }
    void context.reportProgress(step, detail);
  };

  return {
    services: (services) => ({
      ...services,
      service: window.wrap(services.service),
      inferenceService: window.wrap(services.inferenceService),
      onStep,
    }),
    llm: (services) => ({ ...services, service: window.wrap(services.service), onStep }),
    throwIfCanceled: window.throwIfCanceled,
  };
}

/** 舞台回合只要一份 service：它不跑落账之后的结算。 */
export function llmServicesOf(services: TurnServices): LlmServices {
  return {
    service: services.service,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
  };
}

// ---------------------------------------------------------------- 入队与读取

export type ActorTurnInput = { actor: string; expectedVersion?: number; hint?: string };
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
    ...(input.hint === undefined ? {} : { hint: input.hint }),
  });
  return putTurnJob(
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
  return putTurnJob(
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
  return putTurnJob(
    db,
    TURN_JOB.stage,
    game.id,
    stageTurnSerializationKey(game.id, stage.id),
    payload,
  );
}

export type EmptyTurnJobInput = { actors: readonly string[]; expectedVersion?: number };

/** 入队空回合：一个舞台一个作业，入队与执行各校验一次顺位；返回的作业与入队顺序无关。 */
export async function enqueueEmptyTurn(
  db: Database,
  gameRef: string,
  input: EmptyTurnJobInput,
): Promise<JobSnapshot[]> {
  const game = await requireActiveGame(db, gameRef);
  const state = await getGameStateSlice(db, game.id);
  const resolved = [...new Set(input.actors)].map((name) => findActorByName(state, name));
  await assertEmptyTurnTargets(
    db,
    game.id,
    resolved.map(({ actor }) => actor),
  );
  const byStage = new Map<string, string[]>();
  for (const { actor, stage } of resolved) {
    byStage.set(stage.id, [...(byStage.get(stage.id) ?? []), actor.name]);
  }
  const jobs: JobSnapshot[] = [];
  for (const [stageId, actorNames] of byStage) {
    const payload = emptyPayload.parse({
      gameId: game.id,
      actorNames,
      ...versionOf(input.expectedVersion),
    });
    jobs.push(
      await putTurnJob(
        db,
        TURN_JOB.empty,
        game.id,
        stageTurnSerializationKey(game.id, stageId),
        payload,
      ),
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
  return putTurnJob(db, TURN_JOB.world, game.id, worldTurnSerializationKey(game.id), payload);
}

async function requireActiveGame(db: Database, gameRef: string) {
  const game = await getGameMeta(db, gameRef);
  if (game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${game.status}`);
  }
  return game;
}

/** 序列化并落一行作业；`maxAttempts` 固定 1——回合不自动重试，重试归客户端。 */
export async function putTurnJob(
  db: Database,
  kind: string,
  gameId: string,
  serializationKey: string | null,
  payload: Record<string, unknown>,
): Promise<JobSnapshot> {
  try {
    return await new JobStore(db).enqueue({
      kind,
      payload: toJsonValue(payload, `${kind}.payload`),
      queue: TURN_QUEUE,
      gameId,
      ...(serializationKey === null ? {} : { serializationKey }),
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
