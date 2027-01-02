import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { createTurnTrace, type TraceContext, traceEvent } from "../../../var-files/trace";
import { buildNotifyStageTool, parseNotifyStage } from "../../actions/world/notify-stage";
import { GameError } from "../../errors";
import { getGameStateSlice, readTurnDelivery } from "../../game-state";
import { parseStageSeq, stageSeqOf } from "../../kernel/addressing/refs";
import type { TurnStepReporter, WorldTurnResult } from "../../kernel/game-state";
import type { WorldAction, WorldPlan } from "../../kernel/plan/world";
import { loadAgentMemory } from "../../memory/store";
import {
  insertTurnPlan,
  readReadyTurnPlan,
  removeTurnPlan,
  type TurnPlanMeta,
} from "../../persistence/plans";
import { DEFAULT_WORLD_MAX_ITERATIONS } from "../loop-defaults";
import { iterationProgress } from "../step-progress";
import { runTurnLoop } from "../turn-loop/turn";
import { applyWorldPlan, validateWorldPlan } from "./arbitrate";
import { worldTurnContext } from "./context";
import { createWorldPlanSession } from "./plan-session";
import { buildWorldTurnInput } from "./prompt";
import { buildFinishWorldTurnTool, buildWorldLookStageTool, describeStageForWorld } from "./tools";

export type WorldTurnOptions = {
  maxIterations?: number;
  logger?: Logger;
  /** 阶段回调：规划按迭代上报，落账与终结各报一次（作业层用它写进度）。 */
  onStep?: TurnStepReporter;
};

export type WorldPlanBuild = {
  ok: boolean;
  gameId: string;
  subject: { id: string; name: string };
  plan: WorldPlan | null;
  loopSuccess: boolean;
  trace: TraceContext | undefined;
  meta?: TurnPlanMeta;
  rejection?: string;
};

/** world 回合的规划段：跑 loop、定型计划并对当期世界校验；不落账、不推时刻。 */
export async function buildWorldTurnPlan(
  db: Database,
  gameRef: string,
  service: ChatCompletionService,
  options: WorldTurnOptions = {},
): Promise<WorldPlanBuild> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const memory = await loadAgentMemory(db, state.game.id, "world", state.world.id);
  if (!memory) {
    throw new GameError("invalid_state", `world 缺少 memory: ${state.world.name}`);
  }

  const trace = createTurnTrace({
    game: state.game,
    user: state.game.ownerUsername,
    turnKind: "world",
  });
  await traceEvent(trace, {
    event: "turn_start",
    label: state.world.name,
    contentVersion: state.game.contentVersion,
    turnClock: state.game.turnClock,
    at: state.game.turnClock + 1,
  });

  const lookStageTool = buildWorldLookStageTool(state);
  const notifyStageTool = buildNotifyStageTool(
    state.world.stages.map((stage) => stageSeqOf(stage.seq)),
  );
  const finishWorldTurnTool = buildFinishWorldTurnTool();
  const context = worldTurnContext(state);
  const session = createWorldPlanSession();
  const canNotify = context.allowed.includes("notify_stage");

  const maxIterations = options.maxIterations ?? DEFAULT_WORLD_MAX_ITERATIONS;
  const loop = await runTurnLoop(
    {
      site: "world-turn",
      name: state.world.name,
      inputMessage: buildWorldTurnInput(context, maxIterations),
      messages: memory.messages,
      tools: [lookStageTool, ...(canNotify ? [notifyStageTool] : []), finishWorldTurnTool],
      handlers: {
        [lookStageTool.function.name]: (args) => {
          const stageSeq = parseStageSeq(
            args.stageSeq,
            `${lookStageTool.function.name} 的 stageSeq`,
          );
          return describeStageForWorld(state, stageSeq);
        },
        ...(canNotify
          ? {
              [notifyStageTool.function.name]: (args: Record<string, unknown>) => {
                const action: WorldAction = parseNotifyStage(args);
                session.add(action);
                return `${action.kind} 已加入计划`;
              },
            }
          : {}),
        [finishWorldTurnTool.function.name]: () => {
          const empty = session.plan === null;
          session.finish();
          return empty ? "世界计划已终结：本回合无世界级变更" : "世界计划已终结";
        },
      },
      service,
    },
    [finishWorldTurnTool],
    {
      maxIterations,
      ...iterationProgress(options.onStep),
      loopId: randomUUID(),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(trace ? { trace } : {}),
    },
  );

  const plan = session.plan;
  await traceEvent(trace, { event: "plan", actions: plan?.actions ?? [] });
  const validated = await validateWorldPlan(db, state.game.id, plan, loop.success, trace);
  if (!validated.ok) {
    await traceEvent(trace, { event: "turn_end", ok: false, loopSuccess: loop.success });
    return {
      ok: false,
      gameId: state.game.id,
      subject: { id: state.world.id, name: state.world.name },
      plan,
      loopSuccess: loop.success,
      trace,
      ...(validated.rejection === undefined ? {} : { rejection: validated.rejection }),
    };
  }
  return {
    ok: true,
    gameId: state.game.id,
    subject: { id: state.world.id, name: state.world.name },
    plan,
    loopSuccess: loop.success,
    trace,
    meta: {
      loopSuccess: loop.success,
      ...(trace ? { traceTurnId: trace.turnId } : {}),
    },
  };
}

/** 推进一个 world 回合；由调用方显式触发，不随 actor/stage 自动运行。 */
export async function runWorldTurn(
  db: Database,
  gameRef: string,
  service: ChatCompletionService,
  options: WorldTurnOptions = {},
): Promise<WorldTurnResult> {
  const built = await buildWorldTurnPlan(db, gameRef, service, options);
  if (!built.ok || built.plan === null) {
    return {
      ...(await readTurnDelivery(db, built.gameId)),
      ok: false,
      plan: built.plan,
      loopSuccess: built.loopSuccess,
    };
  }
  const planId = randomUUID();
  await insertTurnPlan(db, {
    id: planId,
    gameId: built.gameId,
    kind: "world",
    subjectId: built.subject.id,
    subjectName: built.subject.name,
    status: "ready",
    plan: built.plan,
    meta: built.meta ?? {},
  });
  try {
    const plan = await readReadyTurnPlan<WorldPlan>(db, {
      gameId: built.gameId,
      planId,
      kind: "world",
      subjectId: built.subject.id,
    });
    await options.onStep?.("applying");
    const ok = await applyWorldPlan(db, built.gameId, plan, built.loopSuccess, built.trace, {
      consumePlanId: planId,
      tracePlan: false,
    });
    await traceEvent(built.trace, {
      event: "turn_end",
      ok,
      loopSuccess: built.loopSuccess,
    });
    await options.onStep?.("finalizing");
    return {
      ...(await readTurnDelivery(db, built.gameId)),
      ok,
      plan,
      loopSuccess: built.loopSuccess,
    };
  } catch (error) {
    await removeTurnPlan(db, built.gameId, planId);
    throw error;
  }
}
