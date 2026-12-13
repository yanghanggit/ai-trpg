import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import { createTurnTrace, type TraceContext, traceEvent } from "../../../debug/trace";
import { DEFAULT_ERROR_RETRIES } from "../../../llm";
import { agentLoop } from "../../../llm/agent-loop";
import type { ChatCompletionService } from "../../../llm/protocol";
import {
  countCollection,
  DEFAULT_RAG_TOP_K,
  type EmbeddingProvider,
  searchDocuments,
  TransformersEmbeddingProvider,
  worldCollection,
} from "../../../rag";
import { ACTOR_ACTIONS } from "../../actions/registry";
import { findActorByName } from "../../actor-state";
import { DEFAULT_ACTOR_MAX_ROUNDS } from "../../default-rounds";
import { GameError } from "../../errors";
import { getGameStateSlice, readTurnDelivery } from "../../game-state";
import { handleOf } from "../../kernel/addressing";
import type { ActorTurnResult, TurnStepReporter } from "../../kernel/types";
import { isAlive } from "../../lookup";
import { loadAgentMemory } from "../../memory";
import { isPlayerControlled } from "../../persistence/actor-controls";
import {
  describeRoute,
  describeRouteFailure,
  type RouteWorld,
  resolveRouteQuestion,
  routeWorldFromState,
} from "../../route";
import { settleActorPlan } from "../../settle-plan";
import type { DropBehavior } from "../drop";
import { roundProgress } from "../step-progress";
import { actorTurnContext } from "./context";
import { describeNameCollision } from "./identity";
import { createPlanSession } from "./plan-session";
import { renderActorTurnInput } from "./prompt";
import { buildFinalRoundHint } from "./prompt-hints";
import {
  buildActorLookStageTool,
  buildFinishTurnTool,
  buildGetSelfTool,
  buildGetVisitedStagesTool,
  buildQueryTool,
  buildRecallRouteTool,
  buildRecognizeIdentityTool,
  describeKnowledgeResults,
  describeSelf,
  describeStageForActor,
  describeVisitedStages,
  parseRecallRoute,
  parseRecognizeIdentity,
} from "./tools";

export type AgentTurnOptions = {
  service: ChatCompletionService;
  /** 落账后的推理阶段（换装外观、尸体外观、掉落）需要 LLM；不传则只跑确定性的部分。 */
  inferenceService?: ChatCompletionService;
  maxRounds?: number;
  logger?: Parameters<typeof agentLoop>[0]["logger"];
  /** 真实 RAG provider；所有 actor 都能用 query 检索，测试可注入假 provider。 */
  knowledgeProvider?: EmbeddingProvider;
  /** 覆盖 TRPG_AUDIT_NAMES；测试用来打开回合级名字审计。 */
  auditNameLeaks?: boolean;
  /** 阶段回调：规划阶段按轮上报，落账与收尾由结算层上报。 */
  onStep?: TurnStepReporter;
  /** 死亡收尾调度：CLI 直接跑完，HTTP/作业路径只宣布后入队。 */
  deathDispatch?: "inline" | "job";
  /** 掉落实现；不给用 `dropCorpseMaterials`，`null` 关掉。 */
  drop?: DropBehavior | null;
  /**
   * 上层预先开好的回合轨迹；不给就自己开一条。
   *
   * 同一个 `turnId` 下才能把这一轮之外的记录（如推进对账）挂到同一轮账上，
   * 否则它们会变成一条没有回合边界的孤立轨迹。
   */
  trace?: TraceContext;
};

/**
 * 一个 actor 的一轮，由引擎自己决定：读状态、跑 `agentLoop`、落账。
 *
 * 玩家接管的 actor 走 `submitPlayerTurn`，这里直接拒。
 */
export async function runAgentTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: AgentTurnOptions,
): Promise<ActorTurnResult> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const current = findActorByName(state, actorRef);
  if (!isAlive(current.actor)) {
    throw new GameError("invalid_action", `actor 已死亡: ${current.actor.name}`);
  }
  if (await isPlayerControlled(db, state.game.id, current.actor.id)) {
    throw new GameError("invalid_action", `actor 由玩家端提交: ${current.actor.name}`);
  }

  const memory = await loadAgentMemory(db, state.game.id, "actor", current.actor.id);
  if (!memory) {
    throw new GameError("invalid_state", `actor 缺少 memory: ${current.actor.name}`);
  }
  const maxRounds = options.maxRounds ?? DEFAULT_ACTOR_MAX_ROUNDS;

  const trace = options.trace ?? createTurnTrace({ game: state.game, turnKind: "actor" });
  await traceEvent(trace, {
    event: "turn_start",
    label: current.actor.name,
    actorId: current.actor.id,
    actorName: current.actor.name,
    stageId: current.stage.id,
    stageName: current.stage.name,
    contentVersion: state.game.contentVersion,
    clock: state.game.clock,
    at: state.game.clock + 1,
  });

  const context = actorTurnContext(state, current);
  const session = createPlanSession();
  // 落账与推理共用同一份可选参数；`exactOptionalPropertyTypes` 下只能逐项挑出有值的，
  // 所以先组装一次，避免两处各写一串三元展开而漏掉某一项。
  const optional = {
    ...(options.logger ? { logger: options.logger } : {}),
    ...(trace ? { trace } : {}),
    ...(options.auditNameLeaks === undefined ? {} : { auditNameLeaks: options.auditNameLeaks }),
    ...(options.deathDispatch === undefined ? {} : { deathDispatch: options.deathDispatch }),
    ...(options.drop === undefined ? {} : { drop: options.drop }),
  };

  // 世界知识检索是所有 actor 都能用的只读工具，不按角色开关；返回范围由知识标签决定。
  const queryTool = buildQueryTool();
  // 真实 provider 由调用方注入假实现覆盖：检索是只读工具，不按角色开关。
  const knowledgeProvider = options.knowledgeProvider ?? new TransformersEmbeddingProvider();
  const lookStageTool = buildActorLookStageTool();
  const getSelfTool = buildGetSelfTool();
  const getVisitedStagesTool = buildGetVisitedStagesTool();
  const recallRouteTool = buildRecallRouteTool();
  // 编号始终可见：既能给新签名起名，也能对已有名字重新记录来更新称呼。
  const recognizeIdentityTool = buildRecognizeIdentityTool(
    context.others.map((actor) => handleOf(actor.signature.seq)),
  );
  const finishTurnTool = buildFinishTurnTool();

  let routeWorld: RouteWorld | undefined;
  const routeWorldOnce = () => (routeWorld ??= routeWorldFromState(state, current));

  const actionHandlers = Object.fromEntries(
    context.allowed.map((kind) => [
      kind,
      (args: Record<string, unknown>) => {
        session.addAction(ACTOR_ACTIONS[kind].parse(args));
        return `${kind} 已加入计划`;
      },
    ]),
  );

  const addIdentity = (args: Record<string, unknown>) => {
    const binding = parseRecognizeIdentity(args);
    const note = describeNameCollision({
      state,
      current,
      pending: session.identities,
      binding,
    });
    // 同一个编号重复记时后一次覆盖前一次：既不重复写记忆，也不用额外条数上限。
    const outcome = session.addIdentity(binding);
    return outcome === "updated"
      ? `${binding.handle} 的名字已更新${note}`
      : `名字已加入计划${note}`;
  };

  const loop = await agentLoop({
    site: "actor-turn",
    name: current.actor.name,
    inputMessage: renderActorTurnInput(context, maxRounds),
    messages: memory.messages,
    tools: [
      lookStageTool,
      getSelfTool,
      getVisitedStagesTool,
      recallRouteTool,
      queryTool,
      recognizeIdentityTool,
      ...context.allowed.map((kind) => ACTOR_ACTIONS[kind].buildTool(context)),
      finishTurnTool,
    ],
    handlers: {
      [lookStageTool.function.name]: () => describeStageForActor(state, current),
      [getSelfTool.function.name]: () => describeSelf(current.actor, state.world.gameplayRules),
      [getVisitedStagesTool.function.name]: () =>
        describeVisitedStages(state, current.actor.id, current.stage.id),
      [queryTool.function.name]: async (args: Record<string, unknown>) => {
        const keywords = typeof args.keywords === "string" ? args.keywords.trim() : "";
        if (keywords.length === 0) {
          throw new GameError("invalid_action", "keywords 不能为空");
        }
        // collection 为空 = 这个世界没入库（或换了内容版本），与“查得到但没这条”区分开，
        // 免得把空结果当成事实不存在。
        const collection = worldCollection(state.world.contentKey, state.game.contentVersion);
        const results = await searchDocuments(db, knowledgeProvider, {
          collection,
          query: keywords,
          topK: DEFAULT_RAG_TOP_K,
          access: current.actor.knowledgeAccess,
        });
        if (results.length === 0 && (await countCollection(db, collection)) === 0) {
          return `# 世界知识检索\n检索词：${keywords}\n（这个世界没有可检索的知识）`;
        }
        return describeKnowledgeResults(keywords, results);
      },
      ...actionHandlers,
      [recallRouteTool.function.name]: (args) => {
        const resolution = resolveRouteQuestion(state, current, parseRecallRoute(args));
        if (!resolution.ok) {
          // 失败的回忆也要进认知：同一轮内同一句问题只记一次。
          session.noteRouteFailure(resolution.failure);
          return `# 路线\n${describeRouteFailure(routeWorldOnce(), resolution.failure)}`;
        }
        // 一轮里同一条问题只记一次：重复调用只回话，不重复写记忆。
        session.noteRoute(resolution.query);
        return `# 路线\n${describeRoute(routeWorldOnce(), resolution.query)}`;
      },
      [recognizeIdentityTool.function.name]: (args) => addIdentity(args),
      [finishTurnTool.function.name]: () => {
        session.finish();
        return "计划已收尾";
      },
    },
    terminalTools: [finishTurnTool],
    service: options.service,
    maxRounds,
    ...roundProgress(options.onStep),
    finalRoundHint: buildFinalRoundHint(finishTurnTool.function.name),
    errorRetries: DEFAULT_ERROR_RETRIES,
    loopId: randomUUID(),
    ...optional,
  });

  // 轮次用尽或模型忘记终结时，退回最后一次快照，让已暂存的动作照常落账。
  const plan = session.plan;
  const applied = await settleActorPlan(db, state.game.id, current.actor.id, plan, loop.success, {
    service: options.service,
    ...(options.inferenceService ? { inferenceService: options.inferenceService } : {}),
    ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
    ...optional,
  });
  await traceEvent(trace, {
    event: "turn_end",
    ok: applied.ok,
    loopSuccess: loop.success,
    ...(applied.death ? { detail: applied.death } : {}),
  });

  return {
    ...(await readTurnDelivery(db, state.game.id)),
    ok: applied.ok,
    plan,
    loopSuccess: loop.success,
    needsStage: applied.needsStage ?? false,
    ...(applied.stage == null ? {} : { stage: applied.stage }),
    // 模型的一次行动永远是一个回合。
    countedTurn: true,
    ...(applied.death ? { death: applied.death } : {}),
    ...(applied.deathTasks ? { deathTasks: applied.deathTasks } : {}),
    ...(applied.appearanceError === undefined ? {} : { appearanceError: applied.appearanceError }),
    ...(applied.deathError === undefined ? {} : { deathError: applied.deathError }),
  };
}
