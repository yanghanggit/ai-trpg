/**
 * 计划的显式生命周期：建（定型并校验）→ 读 → 执行（复核落账并消费）→ 放弃。
 *
 * 计划是待执行回合的临时凭据，存在正式 DB 表里、不写历史；执行成功或被拒都在
 * 落账事务内删掉。所有会产出计划的回合入口内部都走同一份存储与消费。
 */

import { randomUUID } from "node:crypto";
import type { Database } from "../db/pool";
import { applyActorPlan } from "../game/actor-plan";
import type { ApplyActorPlanResult } from "../game/actor-plan/types";
import { findActorByName } from "../game/actor-state/locate";
import { buildAgentActorPlan } from "../game/agents/actor-turn/turn";
import { applyStagePlan } from "../game/agents/stage-turn/arbitrate";
import { buildStageTurnPlan } from "../game/agents/stage-turn/turn";
import { applyWorldPlan } from "../game/agents/world-turn/arbitrate";
import { buildWorldTurnPlan } from "../game/agents/world-turn/turn";
import { GameError } from "../game/errors";
import { getGameStateSlice, readTurnDelivery } from "../game/game-state";
import type { ActorPlan } from "../game/kernel/plan/actor";
import type { StagePlan } from "../game/kernel/plan/stage";
import type { WorldPlan } from "../game/kernel/plan/world";
import { nameAuditSince } from "../game/name-audit/config";
import { getGameMeta } from "../game/persistence/games";
import {
  insertTurnPlan,
  listTurnPlans,
  markTurnPlanReady,
  removeTurnPlan,
  requireTurnPlan,
  type TurnPlanKind,
  type TurnPlanMeta,
  type TurnPlanPayload,
  type TurnPlanRecord,
  type TurnPlanStatus,
} from "../game/persistence/plans";
import type { PlayerTurnRequest } from "../game/player/request";
import { buildPlayerActorPlan } from "../game/player/turn";
import { readRound } from "../game/round/read";
import { findStage } from "../game/stage-state/locate";
import { createTurnTrace, type TraceContext, traceEvent } from "../var-files/trace";
import { refreshAppearanceForStageStatusEffects } from "./appearance";
import { settleTurnDeaths } from "./death-after-turn";
import { incompleteOf, type JobResult } from "./jobs";
import {
  type ActorTurnOutput,
  assertExpectedVersion,
  auditTurnNames,
  claimAdvances,
  recordDispatch,
  releaseAdvances,
  type StageTurnOutput,
  settleAfterCommit,
  settleTurnAppearance,
} from "./play";
import type { TurnServices } from "./services";

export type PlanCreateInput =
  | { kind: "actor"; actor: string; control: "agent" }
  | { kind: "actor"; actor: string; control: "player"; turn: PlayerTurnRequest }
  | { kind: "stage"; stage: string }
  | { kind: "world" };

export type TurnPlanView = {
  id: string;
  kind: TurnPlanKind;
  status: TurnPlanStatus;
  subject: { kind: TurnPlanKind; id: string; name: string };
  plan: TurnPlanPayload | null;
  createdAt: string;
  control?: "agent" | "player";
  loopSuccess?: boolean;
  dialogueBlocked?: NonNullable<TurnPlanMeta["dialogueBlocked"]>;
};

export type ExecutePlanOutcome =
  | { kind: "actor"; result: ActorTurnOutput }
  | { kind: "stage" | "world"; result: StageTurnOutput };

/** 公开视图：只暴露客户端需要读的字段；执行上下文留在 meta 里。 */
export function toTurnPlanView(record: TurnPlanRecord): TurnPlanView {
  return {
    id: record.id,
    kind: record.kind,
    status: record.status,
    subject: { kind: record.kind, id: record.subjectId, name: record.subjectName },
    plan: record.status === "ready" ? record.plan : null,
    createdAt: record.createdAt.toISOString(),
    ...(record.meta.control === undefined ? {} : { control: record.meta.control }),
    ...(record.meta.loopSuccess === undefined ? {} : { loopSuccess: record.meta.loopSuccess }),
    ...(record.meta.dialogueBlocked === undefined
      ? {}
      : { dialogueBlocked: record.meta.dialogueBlocked }),
  };
}

export type ResolvedPlanTarget = {
  gameId: string;
  kind: TurnPlanKind;
  subjectId: string;
  subjectName: string;
};

/** 解析计划对象与游戏状态；不校验控制绑定（规划段自己校验并写拒绝）。 */
export async function resolvePlanTarget(
  db: Database,
  gameRef: string,
  input: PlanCreateInput,
): Promise<ResolvedPlanTarget> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  if (input.kind === "world") {
    return {
      gameId: state.game.id,
      kind: "world",
      subjectId: state.world.id,
      subjectName: state.world.name,
    };
  }
  if (input.kind === "stage") {
    const stage = findStage(state, input.stage);
    return { gameId: state.game.id, kind: "stage", subjectId: stage.id, subjectName: stage.name };
  }
  const { actor } = findActorByName(state, input.actor);
  return {
    gameId: state.game.id,
    kind: "actor",
    subjectId: actor.id,
    subjectName: actor.name,
  };
}

export type BuildPlanRecordOutcome =
  | { ok: true; record: TurnPlanRecord }
  | {
      ok: false;
      plan: TurnPlanPayload | null;
      rejection?: string;
      loopSuccess?: boolean;
    };

type PlanBuildInput = {
  db: Database;
  gameRef: string;
  input: PlanCreateInput;
  planId: string;
  gameId: string;
  services: TurnServices;
};

async function buildPlanForRecord(options: PlanBuildInput): Promise<BuildPlanRecordOutcome> {
  const { db, gameRef, input, planId, gameId, services } = options;
  const stepOptions = {
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
  };
  try {
    if (input.kind === "actor" && input.control === "player") {
      const built = await buildPlayerActorPlan(db, gameRef, input.actor, input.turn, {
        ...stepOptions,
        ...(services.judge === undefined ? {} : { judge: services.judge }),
      });
      const record = await markTurnPlanReady(db, gameId, planId, built.plan, built.meta);
      return { ok: true, record };
    }
    if (input.kind === "actor") {
      const built = await buildAgentActorPlan(
        db,
        gameRef,
        input.actor,
        services.service,
        stepOptions,
      );
      return await finalizeBuiltRecord(options, built);
    }
    if (input.kind === "stage") {
      const built = await buildStageTurnPlan(
        db,
        gameRef,
        input.stage,
        services.service,
        stepOptions,
      );
      return await finalizeBuiltRecord(options, built);
    }
    const built = await buildWorldTurnPlan(db, gameRef, services.service, stepOptions);
    return await finalizeBuiltRecord(options, built);
  } catch (error) {
    await removeTurnPlan(db, gameId, planId);
    throw error;
  }
}

async function finalizeBuiltRecord(
  options: PlanBuildInput,
  built: {
    ok: boolean;
    plan: TurnPlanPayload | null;
    meta?: TurnPlanMeta;
    rejection?: string;
    loopSuccess?: boolean;
  },
): Promise<BuildPlanRecordOutcome> {
  if (!built.ok || built.plan === null) {
    await removeTurnPlan(options.db, options.gameId, options.planId);
    return {
      ok: false,
      plan: built.plan,
      ...(built.ok ? {} : built.rejection === undefined ? {} : { rejection: built.rejection }),
      ...(built.ok
        ? {}
        : built.loopSuccess === undefined
          ? {}
          : { loopSuccess: built.loopSuccess }),
    };
  }
  const record = await markTurnPlanReady(
    options.db,
    options.gameId,
    options.planId,
    built.plan,
    built.meta ?? {},
  );
  return { ok: true, record };
}

/** 直接入口建 plan：同步完成规划、校验并写就绪行；失败即报错且不留行。 */
export async function createTurnPlanOp(
  db: Database,
  gameRef: string,
  input: PlanCreateInput,
  services: TurnServices,
  options: { expectedVersion?: number } = {},
): Promise<{ plan: TurnPlanView }> {
  await assertExpectedVersion(db, gameRef, options.expectedVersion);
  const target = await resolvePlanTarget(db, gameRef, input);
  const planId = randomUUID();
  await insertTurnPlan(db, {
    id: planId,
    gameId: target.gameId,
    kind: target.kind,
    subjectId: target.subjectId,
    subjectName: target.subjectName,
    status: "planning",
    plan: null,
    meta: {},
  });
  const outcome = await buildPlanForRecord({
    db,
    gameRef: target.gameId,
    input,
    planId,
    gameId: target.gameId,
    services,
  });
  if (!outcome.ok) {
    throw new GameError("invalid_action", outcome.rejection ?? "计划未生成");
  }
  return { plan: toTurnPlanView(outcome.record) };
}

/** 作业入口的规划段：按已有 planning 行完成定型；失败返回原因并清掉行。 */
export async function buildPlanRecord(
  db: Database,
  gameId: string,
  planId: string,
  input: PlanCreateInput,
  services: TurnServices,
): Promise<{ ok: boolean; rejection?: string }> {
  const record = await requireTurnPlan(db, gameId, planId);
  if (record.status !== "planning") {
    throw new GameError("invalid_state", "计划已完成规划");
  }
  const outcome = await buildPlanForRecord({
    db,
    gameRef: gameId,
    input,
    planId,
    gameId,
    services,
  });
  return {
    ok: outcome.ok,
    ...(!outcome.ok && outcome.rejection !== undefined ? { rejection: outcome.rejection } : {}),
  };
}

export type PlanListQuery = {
  status?: TurnPlanStatus;
  kind?: TurnPlanKind;
  actor?: string;
  stage?: string;
  limit?: number;
};

/** 列出这一局的计划；按主体筛时先把名字解析成实体 id，避免同名跨舞台误匹配。 */
export async function listTurnPlansOp(
  db: Database,
  gameRef: string,
  query: PlanListQuery = {},
): Promise<{ plans: TurnPlanView[] }> {
  const game = await getGameMeta(db, gameRef);
  let subjectId: string | undefined;
  if (query.actor !== undefined || query.stage !== undefined) {
    const state = await getGameStateSlice(db, gameRef);
    if (query.actor !== undefined) {
      subjectId = findActorByName(state, query.actor).actor.id;
    } else if (query.stage !== undefined) {
      subjectId = findStage(state, query.stage).id;
    }
  }
  const records = await listTurnPlans(db, game.id, {
    ...(query.status === undefined ? {} : { status: query.status }),
    ...(query.kind === undefined ? {} : { kind: query.kind }),
    ...(subjectId === undefined ? {} : { subjectId }),
    ...(query.limit === undefined ? {} : { limit: query.limit }),
  });
  return { plans: records.map(toTurnPlanView) };
}

export async function readTurnPlanOp(
  db: Database,
  gameRef: string,
  planId: string,
): Promise<{ plan: TurnPlanView }> {
  const game = await getGameMeta(db, gameRef);
  const record = await requireTurnPlan(db, game.id, planId);
  return { plan: toTurnPlanView(record) };
}

export async function deleteTurnPlanOp(
  db: Database,
  gameRef: string,
  planId: string,
): Promise<{ deleted: string }> {
  const game = await getGameMeta(db, gameRef);
  const removed = await removeTurnPlan(db, game.id, planId);
  if (!removed) {
    throw new GameError("not_found", `计划不存在: ${planId}`);
  }
  return { deleted: planId };
}

function traceOf(
  game: { id: string; slug: string; ownerUsername: string },
  kind: TurnPlanKind,
  meta: TurnPlanMeta,
): TraceContext | undefined {
  const turnKind = kind === "actor" ? (meta.control === "player" ? "player" : "actor") : kind;
  return createTurnTrace({
    game,
    user: game.ownerUsername,
    turnKind,
    ...(meta.traceTurnId === undefined ? {} : { turnId: meta.traceTurnId }),
  });
}

function actorOf(state: Awaited<ReturnType<typeof getGameStateSlice>>, actorId: string) {
  for (const stage of state.world.stages) {
    for (const actor of stage.actors) {
      if (actor.id === actorId) {
        return { actor, stage };
      }
    }
  }
  throw new GameError("not_found", `actor 不存在: ${actorId}`);
}

async function executeActorPlanRecord(
  db: Database,
  gameRef: string,
  record: TurnPlanRecord,
  services: TurnServices,
): Promise<ActorTurnOutput> {
  const state = await getGameStateSlice(db, gameRef);
  const { actor } = actorOf(state, record.subjectId);
  const round = await readRound(db, state.game.id);
  const claims = claimAdvances(state.game.id, [actor]);
  const trace = traceOf(state.game, "actor", record.meta);
  const auditSince = nameAuditSince();
  const plan = record.plan as ActorPlan;
  const loopSuccess = record.meta.loopSuccess ?? true;
  try {
    let applied: ApplyActorPlanResult & { plan: ActorPlan };
    try {
      applied = await applyActorPlan(db, state.game.id, actor.id, plan, loopSuccess, {
        ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
        ...(trace === undefined ? {} : { trace }),
        tracePlan: false,
        consumePlanId: record.id,
        ...(record.meta.waitFallbackNote === undefined
          ? {}
          : { waitFallbackNote: record.meta.waitFallbackNote }),
        ...(record.meta.orderNote === undefined ? {} : { orderNote: record.meta.orderNote }),
        ...(record.meta.knowledgeRecalls === undefined
          ? {}
          : { knowledgeRecalls: record.meta.knowledgeRecalls }),
      });
    } catch (error) {
      await removeTurnPlan(db, state.game.id, record.id);
      throw error;
    }
    await traceEvent(trace, {
      event: "turn_end",
      ok: applied.ok,
      ...(record.meta.loopSuccess === undefined ? {} : { loopSuccess: record.meta.loopSuccess }),
    });
    const delivery = await readTurnDelivery(db, state.game.id);
    if (!applied.ok) {
      if (round !== null) {
        await recordDispatch({ trace, round, actorId: actor.id, actorName: actor.name });
      }
      return {
        ...delivery,
        ok: false,
        plan: applied.plan,
        ...(record.meta.loopSuccess === undefined ? {} : { loopSuccess: record.meta.loopSuccess }),
        needsStage: false,
        ...(record.meta.dialogueBlocked === undefined
          ? {}
          : { dialogueBlocked: record.meta.dialogueBlocked }),
      };
    }
    const settled = await settleAfterCommit(db, state.game.id, {
      actorId: actor.id,
      ...(applied.affixFollowUps === undefined ? {} : { affixFollowUps: applied.affixFollowUps }),
      services,
      trace,
    });
    const appearance = await settleTurnAppearance(
      db,
      delivery.state,
      actor.name,
      applied.appearanceDue === true || settled.statusEffectsChangedAppearance,
      services,
      applied.appearanceVictims ?? [],
    );
    if (round !== null) {
      await recordDispatch({ trace, round, actorId: actor.id, actorName: actor.name });
    }
    return {
      ok: true,
      plan: applied.plan,
      ...(record.meta.loopSuccess === undefined ? {} : { loopSuccess: record.meta.loopSuccess }),
      needsStage: (applied.needsStage ?? false) || appearance.appearanceNotified === true,
      ...(applied.stage == null ? {} : { stage: applied.stage }),
      state: delivery.state,
      messageCursor: delivery.messageCursor,
      ...(appearance.appearanceError === undefined
        ? {}
        : { appearanceError: appearance.appearanceError }),
      ...(settled.statusEffectsError === undefined
        ? {}
        : { statusEffectsError: settled.statusEffectsError }),
      ...(settled.statusEffectSettlementError === undefined
        ? {}
        : { statusEffectSettlementError: settled.statusEffectSettlementError }),
      ...(record.meta.dialogueBlocked === undefined
        ? {}
        : { dialogueBlocked: record.meta.dialogueBlocked }),
      ...(await settleTurnDeaths(
        db,
        state.game.id,
        { actorId: actor.id, actorName: actor.name, killed: applied.killed ?? [] },
        { ...services, ...(trace === undefined ? {} : { trace }) },
      )),
    };
  } finally {
    releaseAdvances(claims);
    await auditTurnNames(db, state.game.id, auditSince, services, trace);
  }
}

async function executeStagePlanRecord(
  db: Database,
  gameRef: string,
  record: TurnPlanRecord,
  services: TurnServices,
): Promise<StageTurnOutput> {
  const state = await getGameStateSlice(db, gameRef);
  const trace = traceOf(state.game, "stage", record.meta);
  const plan = record.plan as StagePlan;
  const loopSuccess = record.meta.loopSuccess ?? true;
  try {
    await services.onStep?.("applying");
    const applied = await applyStagePlan(
      db,
      state.game.id,
      record.subjectId,
      plan,
      loopSuccess,
      trace,
      { consumePlanId: record.id, tracePlan: false },
    );
    await traceEvent(trace, { event: "turn_end", ok: applied.ok, loopSuccess });
    await services.onStep?.("finalizing");
    const delivery = await readTurnDelivery(db, state.game.id);
    if (applied.statusEffects.length > 0) {
      await refreshAppearanceForStageStatusEffects(
        db,
        { ...delivery, ok: applied.ok, plan, loopSuccess, statusEffects: applied.statusEffects },
        {
          service: services.service,
          ...(services.logger === undefined ? {} : { logger: services.logger }),
        },
      );
    }
    return {
      ok: applied.ok,
      plan,
      loopSuccess,
      state: delivery.state,
      messageCursor: delivery.messageCursor,
    };
  } catch (error) {
    await removeTurnPlan(db, state.game.id, record.id);
    throw error;
  }
}

async function executeWorldPlanRecord(
  db: Database,
  gameRef: string,
  record: TurnPlanRecord,
  services: TurnServices,
): Promise<StageTurnOutput> {
  const state = await getGameStateSlice(db, gameRef);
  const trace = traceOf(state.game, "world", record.meta);
  const plan = record.plan as WorldPlan;
  const loopSuccess = record.meta.loopSuccess ?? true;
  try {
    await services.onStep?.("applying");
    const ok = await applyWorldPlan(db, state.game.id, plan, loopSuccess, trace, {
      consumePlanId: record.id,
      tracePlan: false,
    });
    await traceEvent(trace, { event: "turn_end", ok, loopSuccess });
    await services.onStep?.("finalizing");
    const delivery = await readTurnDelivery(db, state.game.id);
    return {
      ok,
      plan,
      loopSuccess,
      state: delivery.state,
      messageCursor: delivery.messageCursor,
    };
  } catch (error) {
    await removeTurnPlan(db, state.game.id, record.id);
    throw error;
  }
}

/** 执行一份就绪计划：校验并落账，成功或被拒都会消费掉这份计划。 */
export async function executeTurnPlanOp(
  db: Database,
  gameRef: string,
  planId: string,
  services: TurnServices,
  options: { expectedVersion?: number } = {},
): Promise<ExecutePlanOutcome> {
  await assertExpectedVersion(db, gameRef, options.expectedVersion);
  const game = await getGameMeta(db, gameRef);
  const record = await requireTurnPlan(db, game.id, planId);
  if (record.status !== "ready") {
    throw new GameError("invalid_state", "计划尚未就绪");
  }
  if (record.kind === "actor") {
    return {
      kind: "actor",
      result: await executeActorPlanRecord(db, gameRef, record, services),
    };
  }
  if (record.kind === "stage") {
    return {
      kind: "stage",
      result: await executeStagePlanRecord(db, gameRef, record, services),
    };
  }
  return {
    kind: "world",
    result: await executeWorldPlanRecord(db, gameRef, record, services),
  };
}

/** 执行后的作业摘要：形状与回合作业结果同源。 */
export function planExecutionJobResult(outcome: ExecutePlanOutcome): {
  ok: boolean;
  messageCursor: number;
  actions?: string[];
  needsStage?: boolean;
  stage?: { id: string; name: string };
  loopSuccess?: boolean;
  dialogueBlocked?: NonNullable<ActorTurnOutput["dialogueBlocked"]>;
  incomplete?: NonNullable<JobResult["incomplete"]>;
} {
  if (outcome.kind !== "actor") {
    return {
      ok: outcome.result.ok,
      messageCursor: outcome.result.messageCursor,
      loopSuccess: outcome.result.loopSuccess,
    };
  }
  const result = outcome.result;
  return {
    ok: result.ok,
    messageCursor: result.messageCursor,
    actions: result.ok ? result.plan.actions.map((action) => action.kind) : [],
    needsStage: result.needsStage,
    ...(result.stage === undefined ? {} : { stage: result.stage }),
    ...(result.loopSuccess === undefined ? {} : { loopSuccess: result.loopSuccess }),
    ...(result.dialogueBlocked === undefined
      ? {}
      : {
          dialogueBlocked: {
            ...result.dialogueBlocked,
            categories: [...result.dialogueBlocked.categories],
          },
        }),
    ...incompleteOf(result),
  };
}
