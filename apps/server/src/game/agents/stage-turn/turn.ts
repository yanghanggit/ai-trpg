import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { createTurnTrace, type TraceContext, traceEvent } from "../../../var-files/trace";
import { STAGE_ACTION_KINDS } from "../../actions/catalog";
import { STAGE_ACTION_TOOLKITS } from "../../actions/stage/toolkit";
import { GameError } from "../../errors";
import { getGameStateSlice, readTurnDelivery } from "../../game-state";
import type { StageTurnResult, TurnStepReporter } from "../../kernel/game-state";
import type { StagePlan } from "../../kernel/plan/stage";
import { ensureStageOpeningBriefing } from "../../memory/stage-opening";
import { loadAgentMemory } from "../../memory/store";
import {
  insertTurnPlan,
  readReadyTurnPlan,
  removeTurnPlan,
  type TurnPlanMeta,
} from "../../persistence/plans";
import { findStage } from "../../stage-state/locate";
import { DEFAULT_STAGE_MAX_ITERATIONS } from "../loop-defaults";
import { iterationProgress } from "../step-progress";
import { runTurnLoop } from "../turn-loop/turn";
import { applyStagePlan, validateStagePlan } from "./arbitrate";
import { stageTurnContext } from "./context";
import { createStagePlanSession } from "./plan-session";
import { renderStageTurnInput } from "./prompt";
import { buildFinishStageTurnTool } from "./tools";

export type StageTurnOptions = {
  maxIterations?: number;
  logger?: Logger;
  /** 阶段回调：规划按迭代上报，落账与终结各报一次（作业层用它写进度）。 */
  onStep?: TurnStepReporter;
};

export type StagePlanBuild = {
  ok: boolean;
  gameId: string;
  subject: { id: string; name: string };
  plan: StagePlan | null;
  loopSuccess: boolean;
  trace: TraceContext | undefined;
  meta?: TurnPlanMeta;
  rejection?: string;
};

/** stage 回合的规划段：跑 loop、定型计划并对当期世界校验；不落账、不推时刻。 */
export async function buildStageTurnPlan(
  db: Database,
  gameRef: string,
  stageRef: string,
  service: ChatCompletionService,
  options: StageTurnOptions = {},
): Promise<StagePlanBuild> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const stage = findStage(state, stageRef);
  let memory = await loadAgentMemory(db, state.game.id, "stage", stage.id);
  if (!memory) {
    throw new GameError("invalid_state", `stage 缺少 memory: ${stage.name}`);
  }
  // 开场简报在第一次推动时才进记忆；写完重读一遍，这一回合就要看得见。
  if (await ensureStageOpeningBriefing(db, memory, stage.openingBriefing)) {
    memory = (await loadAgentMemory(db, state.game.id, "stage", stage.id)) ?? memory;
  }

  const trace = createTurnTrace({
    game: state.game,
    user: state.game.ownerUsername,
    turnKind: "stage",
  });
  await traceEvent(trace, {
    event: "turn_start",
    label: stage.name,
    stageId: stage.id,
    stageName: stage.name,
    contentVersion: state.game.contentVersion,
    turnClock: state.game.turnClock,
    at: state.game.turnClock + 1,
  });

  const context = stageTurnContext(state, stage);
  const finishStageTurnTool = buildFinishStageTurnTool();
  const session = createStagePlanSession();

  const toolKinds = STAGE_ACTION_KINDS.filter(
    (kind) =>
      context.allowed.includes(kind) && (STAGE_ACTION_TOOLKITS[kind].available?.(context) ?? true),
  );

  const actionHandlers = Object.fromEntries(
    toolKinds.map((kind) => [
      kind,
      (args: Record<string, unknown>) => STAGE_ACTION_TOOLKITS[kind].collect(session, args),
    ]),
  );

  const loop = await runTurnLoop(
    {
      site: "stage-turn",
      name: stage.name,
      inputMessage: renderStageTurnInput(context),
      messages: memory.messages,
      tools: [
        ...toolKinds.map((kind) => STAGE_ACTION_TOOLKITS[kind].build(context)),
        finishStageTurnTool,
      ],
      handlers: {
        ...actionHandlers,
        [finishStageTurnTool.function.name]: () => {
          session.finish();
          return "计划已终结";
        },
      },
      service,
    },
    [finishStageTurnTool],
    {
      maxIterations: options.maxIterations ?? DEFAULT_STAGE_MAX_ITERATIONS,
      ...iterationProgress(options.onStep),
      loopId: randomUUID(),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(trace ? { trace } : {}),
    },
  );

  const plan = session.plan;
  await traceEvent(trace, { event: "plan", actions: plan?.actions ?? [] });
  const validated = await validateStagePlan(db, state.game.id, stage.id, plan, loop.success, trace);
  if (!validated.ok) {
    await traceEvent(trace, { event: "turn_end", ok: false, loopSuccess: loop.success });
    return {
      ok: false,
      gameId: state.game.id,
      subject: { id: stage.id, name: stage.name },
      plan,
      loopSuccess: loop.success,
      trace,
      ...(validated.rejection === undefined ? {} : { rejection: validated.rejection }),
    };
  }
  return {
    ok: true,
    gameId: state.game.id,
    subject: { id: stage.id, name: stage.name },
    plan,
    loopSuccess: loop.success,
    trace,
    meta: {
      loopSuccess: loop.success,
      ...(trace ? { traceTurnId: trace.turnId } : {}),
    },
  };
}

/** stage 回合由调用方显式推动，不随 actor 行动自动运行。 */
export async function runStageTurn(
  db: Database,
  gameRef: string,
  stageRef: string,
  service: ChatCompletionService,
  options: StageTurnOptions = {},
): Promise<StageTurnResult> {
  const built = await buildStageTurnPlan(db, gameRef, stageRef, service, options);
  if (!built.ok || built.plan === null) {
    return {
      ...(await readTurnDelivery(db, built.gameId)),
      ok: false,
      plan: built.plan,
      loopSuccess: built.loopSuccess,
      statusEffects: [],
    };
  }
  const planId = randomUUID();
  await insertTurnPlan(db, {
    id: planId,
    gameId: built.gameId,
    kind: "stage",
    subjectId: built.subject.id,
    subjectName: built.subject.name,
    status: "ready",
    plan: built.plan,
    meta: built.meta ?? {},
  });
  try {
    const plan = await readReadyTurnPlan<StagePlan>(db, {
      gameId: built.gameId,
      planId,
      kind: "stage",
      subjectId: built.subject.id,
    });
    await options.onStep?.("applying");
    const applied = await applyStagePlan(
      db,
      built.gameId,
      built.subject.id,
      plan,
      built.loopSuccess,
      built.trace,
      { consumePlanId: planId, tracePlan: false },
    );
    await traceEvent(built.trace, {
      event: "turn_end",
      ok: applied.ok,
      loopSuccess: built.loopSuccess,
    });
    await options.onStep?.("finalizing");
    return {
      ...(await readTurnDelivery(db, built.gameId)),
      ok: applied.ok,
      plan,
      loopSuccess: built.loopSuccess,
      statusEffects: applied.statusEffects,
    };
  } catch (error) {
    await removeTurnPlan(db, built.gameId, planId);
    throw error;
  }
}
