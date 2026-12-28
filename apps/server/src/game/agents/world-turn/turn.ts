import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import { createTurnTrace, traceEvent } from "../../../debug/trace";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { GameError } from "../../errors";
import { getGameStateSlice, readTurnDelivery } from "../../game-state";
import { parseStageSeq, stageSeqOf } from "../../kernel/addressing/refs";
import type { TurnStepReporter, WorldTurnResult } from "../../kernel/game-state";
import type { WorldAction } from "../../kernel/plan";
import { loadAgentMemory } from "../../memory/store";
import { DEFAULT_WORLD_MAX_ROUNDS } from "../loop-defaults";
import { roundProgress } from "../step-progress";
import { runTurnLoop } from "../turn-loop/turn";
import { applyWorldPlan } from "./arbitrate";
import { createWorldPlanSession } from "./plan-session";
import { buildWorldTurnInput } from "./prompt";
import {
  buildFinishWorldTurnTool,
  buildNotifyStageTool,
  buildWorldLookStageTool,
  describeStageForWorld,
  parseNotifyStage,
} from "./tools";

export type WorldTurnOptions = {
  maxRounds?: number;
  logger?: Logger;
  /** 阶段回调：规划按轮上报，落账与收尾各报一次（作业层用它写进度）。 */
  onStep?: TurnStepReporter;
};

/** 推进一个 world 回合；由调用方显式触发，不随 actor/stage 自动运行。 */
export async function runWorldTurn(
  db: Database,
  gameRef: string,
  service: ChatCompletionService,
  options: WorldTurnOptions = {},
): Promise<WorldTurnResult> {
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
    clock: state.game.clock,
    at: state.game.clock + 1,
  });

  const lookStageTool = buildWorldLookStageTool(state);
  const notifyStageTool = buildNotifyStageTool(
    state.world.stages.map((stage) => stageSeqOf(stage.seq)),
  );
  const finishWorldTurnTool = buildFinishWorldTurnTool();
  const session = createWorldPlanSession();
  const canNotify = state.world.actions.includes("notify_stage");

  const maxRounds = options.maxRounds ?? DEFAULT_WORLD_MAX_ROUNDS;
  const loop = await runTurnLoop(
    {
      site: "world-turn",
      name: state.world.name,
      inputMessage: buildWorldTurnInput(state, maxRounds),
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
          return empty ? "世界计划已收尾：本轮无世界级变更" : "世界计划已收尾";
        },
      },
      service,
    },
    [finishWorldTurnTool],
    {
      maxRounds,
      ...roundProgress(options.onStep),
      loopId: randomUUID(),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(trace ? { trace } : {}),
    },
  );

  await options.onStep?.("applying");
  const ok = await applyWorldPlan(db, state.game.id, session.plan, loop.success, trace);
  await traceEvent(trace, { event: "turn_end", ok, loopSuccess: loop.success });
  await options.onStep?.("finalizing");

  return {
    ...(await readTurnDelivery(db, state.game.id)),
    ok,
    plan: session.plan,
    loopSuccess: loop.success,
  };
}
