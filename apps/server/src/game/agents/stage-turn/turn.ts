import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import { createTurnTrace, traceEvent } from "../../../debug/trace";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { GameError } from "../../errors";
import { getGameStateSlice, readTurnDelivery } from "../../game-state";
import type { StageTurnResult, TurnStepReporter } from "../../kernel/game-state";
import { ensureStageOpeningBriefing } from "../../memory/stage-opening";
import { loadAgentMemory } from "../../memory/store";
import { findStage } from "../../stage-state/locate";
import { DEFAULT_STAGE_MAX_ROUNDS } from "../loop-defaults";
import { roundProgress } from "../step-progress";
import { runTurnLoop } from "../turn-loop/turn";
import { applyStagePlan } from "./arbitrate";
import { STAGE_ACTION_KINDS, stageTurnContext } from "./context";
import { createStagePlanSession } from "./plan-session";
import { renderStageTurnInput } from "./prompt";
import { STAGE_ACTION_TOOLKITS } from "./toolkit";
import { buildFinishStageTurnTool } from "./tools";

export type StageTurnOptions = {
  maxRounds?: number;
  logger?: Logger;
  /** 阶段回调：规划按轮上报，落账与收尾各报一次（作业层用它写进度）。 */
  onStep?: TurnStepReporter;
};

/** stage 回合由调用方显式推动，不随 actor 行动自动运行。 */
export async function runStageTurn(
  db: Database,
  gameRef: string,
  stageRef: string,
  service: ChatCompletionService,
  options: StageTurnOptions = {},
): Promise<StageTurnResult> {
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
    clock: state.game.clock,
    at: state.game.clock + 1,
  });

  const context = stageTurnContext(state, stage);
  const finishStageTurnTool = buildFinishStageTurnTool();
  const session = createStagePlanSession();

  // 能力清单是上限，具体工具还要看此刻有没有用武之地（例如通道全开着就没事可开）。
  const toolKinds = STAGE_ACTION_KINDS.filter(
    (kind) =>
      context.allowed.includes(kind) && (STAGE_ACTION_TOOLKITS[kind].available?.(context) ?? true),
  );

  const actionHandlers = Object.fromEntries(
    toolKinds.map((kind) => [
      kind,
      (args: Record<string, unknown>) => STAGE_ACTION_TOOLKITS[kind].apply(session, args),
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
          return "计划已收尾";
        },
      },
      service,
    },
    [finishStageTurnTool],
    {
      maxRounds: options.maxRounds ?? DEFAULT_STAGE_MAX_ROUNDS,
      ...roundProgress(options.onStep),
      loopId: randomUUID(),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(trace ? { trace } : {}),
    },
  );

  await options.onStep?.("applying");
  const applied = await applyStagePlan(
    db,
    state.game.id,
    stage.id,
    session.plan,
    loop.success,
    trace,
  );
  await traceEvent(trace, { event: "turn_end", ok: applied.ok, loopSuccess: loop.success });
  await options.onStep?.("finalizing");

  return {
    ...(await readTurnDelivery(db, state.game.id)),
    ok: applied.ok,
    plan: session.plan,
    loopSuccess: loop.success,
    // 施予的回执交给推理端：外观重算不进落账事务。
    effects: applied.effects,
  };
}
