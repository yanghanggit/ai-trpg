import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import { loopErrorReason } from "../../../llm/agent-loop";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import type { TraceContext } from "../../../var-files/trace";
import { buildDropMaterialsTool, parseDropMaterials } from "../../actions/death/drop-materials";
import { findActorByName } from "../../actor-state/locate";
import { GameError } from "../../errors";
import { getGameStateSlice } from "../../game-state";
import type { DeathPlan } from "../../kernel/plan/death";
import { isAlive } from "../../lookup";
import { loadAgentMemory } from "../../memory/store";
import { DEFAULT_DEATH_MAX_ITERATIONS } from "../loop-defaults";
import { runTurnLoop } from "../turn-loop/turn";
import { deathPlanContext } from "./context";
import { createDeathPlanSession } from "./plan-session";
import { buildDeathPlanInput } from "./prompt";
import { DEATH_PLAN_TOOL_NAMES } from "./tool-names";
import { buildFinishActorDeathTool } from "./tools";

export type DeathPlanOptions = {
  maxIterations?: number;
  logger?: Logger;
  trace?: TraceContext;
};

/** 死亡计划的成果：终结后的计划，或失败原因；失败时计划为空。 */
export type DeathPlanOutcome = {
  ok: boolean;
  plan: DeathPlan;
  reason?: string;
};

/** 死亡计划的执行签名：可替换、可置空。 */
export type DeathPlanBehavior = (
  db: Database,
  gameRef: string,
  actorRef: string,
  service: ChatCompletionService,
  options?: DeathPlanOptions,
) => Promise<DeathPlanOutcome>;

/**
 * 死亡计划：沿用死者宪法与记忆跑一次计划，只提交死亡阶段动作。
 *
 * 只认终结工具冻结的计划，未终结的草稿作废；不写记忆，也不落回合计划表。
 */
export async function runDeathPlan(
  db: Database,
  gameRef: string,
  actorRef: string,
  service: ChatCompletionService,
  options: DeathPlanOptions = {},
): Promise<DeathPlanOutcome> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const current = findActorByName(state, actorRef);
  if (isAlive(current.actor)) {
    throw new GameError("invalid_state", `actor 未死亡: ${current.actor.name}`);
  }
  const memory = await loadAgentMemory(db, state.game.id, "actor", current.actor.id);
  if (!memory) {
    throw new GameError("invalid_state", `actor 缺少 memory: ${current.actor.name}`);
  }

  const context = deathPlanContext(state, current);
  const session = createDeathPlanSession();
  const dropMaterialsTool = buildDropMaterialsTool();
  const finishActorDeathTool = buildFinishActorDeathTool();
  const canDrop = context.allowed.includes("drop_materials");
  const maxIterations = options.maxIterations ?? DEFAULT_DEATH_MAX_ITERATIONS;

  const loop = await runTurnLoop(
    {
      site: "death-plan",
      name: current.actor.name,
      inputMessage: buildDeathPlanInput(context, maxIterations),
      messages: memory.messages,
      tools: [...(canDrop ? [dropMaterialsTool] : []), finishActorDeathTool],
      handlers: {
        ...(canDrop
          ? {
              [dropMaterialsTool.function.name]: (args: Record<string, unknown>) => {
                session.addAction(parseDropMaterials(args, context.actorNames));
                return "材料已加入死亡计划";
              },
            }
          : {}),
        [finishActorDeathTool.function.name]: () => {
          session.finish();
          return "死亡计划已终结";
        },
      },
      service,
    },
    [finishActorDeathTool],
    {
      mutateMessages: false,
      maxIterations,
      loopId: randomUUID(),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.trace ? { trace: options.trace } : {}),
    },
  );

  if (session.plan === null) {
    return {
      ok: false,
      plan: { actions: [] },
      reason: loop.success
        ? `模型未调用 ${DEATH_PLAN_TOOL_NAMES.finishTurn} 终结死亡计划`
        : (loopErrorReason(loop) ?? "死亡计划未完成"),
    };
  }
  return { ok: true, plan: session.plan };
}
