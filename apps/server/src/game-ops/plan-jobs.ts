/**
 * 计划作业：建 plan 与执行 plan 各一个作业，与回合共用队列。
 *
 * 建 plan 的作业只做规划与校验，成功写就绪行、失败清行并失败；执行作业消费
 * 就绪计划落账，摘要与回合作业同形。
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Database } from "../db/pool";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import { getGameMeta } from "../game/persistence/games";
import {
  insertTurnPlan,
  readTurnPlan,
  removeTurnPlan,
  requireTurnPlan,
  type TurnPlanRecord,
} from "../game/persistence/plans";
import {
  playerActionBodySchema,
  playerTurnSchema,
  requireTurnContent,
} from "../game/player/request";
import { defineJob } from "../jobs/registry";
import type { JobContext, JobDefinition, JobSnapshot } from "../jobs/types";
import type { GameJobDeps, JobResult } from "./jobs";
import { PLAN_JOB } from "./plan-kinds";
import {
  buildPlanRecord,
  executeTurnPlanOp,
  type PlanCreateInput,
  planExecutionJobResult,
  resolvePlanTarget,
  type TurnPlanView,
  toTurnPlanView,
} from "./plans";
import { assertExpectedVersion } from "./play";
import {
  cancelGuard,
  putTurnJob,
  stageTurnSerializationKey,
  TURN_QUEUE,
  worldTurnSerializationKey,
} from "./turn-jobs";

const gameId = z.string().trim().min(1);
const planId = z.string().trim().min(1);
const expectedVersion = z.number().int().min(0).optional();

const planCreatePayload = z
  .object({
    gameId,
    planId,
    kind: z.enum(["actor", "stage", "world"]),
    actor: z.string().trim().min(1).optional(),
    stage: z.string().trim().min(1).optional(),
    control: z.enum(["agent", "player"]).optional(),
    actions: z.array(playerActionBodySchema).optional(),
    expectedVersion,
  })
  .superRefine((value, ctx) => {
    if (value.kind === "actor") {
      if (value.actor === undefined) {
        ctx.addIssue({ code: "custom", path: ["actor"], message: "需要 actor" });
      }
      if (value.control === undefined) {
        ctx.addIssue({ code: "custom", path: ["control"], message: "需要 control" });
      }
      if (value.control === "player") {
        if (value.actions === undefined || value.actions.length === 0) {
          ctx.addIssue({ code: "custom", path: ["actions"], message: "需要一条动作" });
        } else {
          requireTurnContent({ actions: value.actions }, ctx);
        }
      } else if (value.control === "agent" && value.actions !== undefined) {
        ctx.addIssue({ code: "custom", path: ["actions"], message: "agent 计划不接受动作数据" });
      }
      return;
    }
    if (value.kind === "stage" && value.stage === undefined) {
      ctx.addIssue({ code: "custom", path: ["stage"], message: "需要 stage" });
    }
  });

const planExecutePayload = z.object({ gameId, planId, expectedVersion });

type PlanCreatePayload = z.infer<typeof planCreatePayload>;
type PlanExecutePayload = z.infer<typeof planExecutePayload>;

function inputOfPayload(payload: PlanCreatePayload): PlanCreateInput {
  if (payload.kind === "world") {
    return { kind: "world" };
  }
  if (payload.kind === "stage") {
    return { kind: "stage", stage: payload.stage ?? "" };
  }
  const actor = payload.actor ?? "";
  if (payload.control === "player") {
    return {
      kind: "actor",
      actor,
      control: "player",
      turn: playerTurnSchema.parse({ actions: payload.actions ?? [] }),
    };
  }
  return { kind: "actor", actor, control: "agent" };
}

/** 入队一次计划创建：先落 planning 行，再把规划交给作业；返回行视图与作业。 */
export async function enqueuePlanCreate(
  db: Database,
  gameRef: string,
  input: PlanCreateInput,
  expectedVersionValue?: number,
): Promise<{ plan: TurnPlanView; job: JobSnapshot }> {
  const target = await resolvePlanTarget(db, gameRef, input);
  const id = randomUUID();
  await insertTurnPlan(db, {
    id,
    gameId: target.gameId,
    kind: target.kind,
    subjectId: target.subjectId,
    subjectName: target.subjectName,
    status: "planning",
    plan: null,
    meta: {},
  });
  const payload = planCreatePayload.parse({
    gameId: target.gameId,
    planId: id,
    kind: target.kind,
    ...(input.kind === "actor" ? { actor: input.actor, control: input.control } : {}),
    ...(input.kind === "stage" ? { stage: input.stage } : {}),
    ...(input.kind === "actor" && input.control === "player"
      ? { actions: input.turn.actions ?? [] }
      : {}),
    ...(expectedVersionValue === undefined ? {} : { expectedVersion: expectedVersionValue }),
  });
  try {
    const job = await putTurnJob(db, PLAN_JOB.create, target.gameId, null, payload);
    const record = await readTurnPlan(db, target.gameId, id);
    if (record === null) {
      throw new GameError("not_found", `计划不存在: ${id}`);
    }
    return { plan: toTurnPlanView(record), job };
  } catch (error) {
    await removeTurnPlan(db, target.gameId, id);
    throw error;
  }
}

async function laneOfPlan(db: Database, gameIdValue: string, record: TurnPlanRecord) {
  if (record.kind === "world") {
    return worldTurnSerializationKey(gameIdValue);
  }
  if (record.kind === "stage") {
    return stageTurnSerializationKey(gameIdValue, record.subjectId);
  }
  const state = await getGameStateSlice(db, gameIdValue);
  for (const stage of state.world.stages) {
    if (stage.actors.some((actor) => actor.id === record.subjectId)) {
      return stageTurnSerializationKey(gameIdValue, stage.id);
    }
  }
  throw new GameError("not_found", `actor 不存在: ${record.subjectName}`);
}

/** 入队一次计划执行：计划必须已就绪，执行作业占用对应车道。 */
export async function enqueuePlanExecute(
  db: Database,
  gameRef: string,
  planIdValue: string,
  expectedVersionValue?: number,
): Promise<JobSnapshot> {
  const game = await getGameMeta(db, gameRef);
  if (game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${game.status}`);
  }
  const record = await requireTurnPlan(db, game.id, planIdValue);
  if (record.status !== "ready") {
    throw new GameError("invalid_state", "计划尚未就绪");
  }
  const lane = await laneOfPlan(db, game.id, record);
  const payload = planExecutePayload.parse({
    gameId: game.id,
    planId: planIdValue,
    ...(expectedVersionValue === undefined ? {} : { expectedVersion: expectedVersionValue }),
  });
  return putTurnJob(db, PLAN_JOB.execute, game.id, lane, payload);
}

async function runPlanCreateJob(
  deps: GameJobDeps,
  payload: PlanCreatePayload,
  context: JobContext,
): Promise<JobResult> {
  const db = deps.db();
  await assertExpectedVersion(db, payload.gameId, payload.expectedVersion);
  const guard = cancelGuard(context);
  await context.reportProgress("planning");
  try {
    const outcome = await buildPlanRecord(
      db,
      payload.gameId,
      payload.planId,
      inputOfPayload(payload),
      guard.services(deps.services()),
    );
    guard.throwIfCanceled();
    if (!outcome.ok) {
      throw new GameError("invalid_action", outcome.rejection ?? "计划未生成");
    }
    return { ok: true, planId: payload.planId };
  } catch (error) {
    await removeTurnPlan(db, payload.gameId, payload.planId);
    throw error;
  }
}

async function runPlanExecuteJob(
  deps: GameJobDeps,
  payload: PlanExecutePayload,
  context: JobContext,
): Promise<JobResult> {
  const db = deps.db();
  const guard = cancelGuard(context);
  await context.reportProgress("applying");
  const outcome = await executeTurnPlanOp(
    db,
    payload.gameId,
    payload.planId,
    guard.services({ ...deps.services(), deathDispatch: "job" }),
    {
      ...(payload.expectedVersion === undefined
        ? {}
        : { expectedVersion: payload.expectedVersion }),
    },
  );
  return { ...planExecutionJobResult(outcome), planId: payload.planId } as JobResult;
}

export function planJobDefinitions(
  deps: GameJobDeps,
): [JobDefinition<PlanCreatePayload, JobResult>, JobDefinition<PlanExecutePayload, JobResult>] {
  return [
    defineJob({
      name: PLAN_JOB.create,
      queue: TURN_QUEUE,
      payload: planCreatePayload,
      run: (payload, context) => runPlanCreateJob(deps, payload, context),
    }),
    defineJob({
      name: PLAN_JOB.execute,
      queue: TURN_QUEUE,
      payload: planExecutePayload,
      run: (payload, context) => runPlanExecuteJob(deps, payload, context),
    }),
  ];
}
