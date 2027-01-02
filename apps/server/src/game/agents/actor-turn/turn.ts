import { randomUUID } from "node:crypto";
import type { EmbeddingProvider } from "@ai-trpg/embedding/types";
import type { Database } from "../../../db/pool";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { DEFAULT_RAG_TOP_K } from "../../../rag/constants";
import { sharedEmbeddingProvider } from "../../../rag/embeddings";
import { personalCollection, worldCollection } from "../../../rag/knowledge";
import { countCollection, searchDocuments } from "../../../rag/store";
import type { RagSearchResult } from "../../../rag/types";
import { createTurnTrace, type TraceContext, traceEvent } from "../../../var-files/trace";
import { ACTOR_ACTIONS } from "../../actions/actor/registry";
import { actionClassOf, isDialogueKind } from "../../actions/catalog";
import { applyActorPlan, validateActorPlan } from "../../actor-plan";
import { canonicalizeActorPlan, EMPTY_PLAN_NOTE } from "../../actor-plan/normalize";
import { findActorByName } from "../../actor-state/locate";
import { GameError } from "../../errors";
import { getGameStateSlice, readTurnDelivery } from "../../game-state";
import { itemChoiceOf } from "../../item-state/choice";
import { signatureSeqOf } from "../../kernel/addressing/refs";
import type { ActorTurnResult, TurnStepReporter } from "../../kernel/game-state";
import type { ActorPlan } from "../../kernel/plan/actor";
import { isAlive } from "../../lookup";
import type { KnowledgeRecall } from "../../memory/knowledge-recall";
import { loadAgentMemory } from "../../memory/store";
import { isPlayerControlled } from "../../persistence/actor-controls";
import {
  insertTurnPlan,
  readReadyTurnPlan,
  removeTurnPlan,
  type TurnPlanMeta,
} from "../../persistence/plans";
import { resolveRouteQuestion, routeWorldFromState } from "../../route-recall/build";
import { describeRoute, describeRouteFailure } from "../../route-recall/describe";
import type { RouteWorld } from "../../route-recall/types";
import { DEFAULT_ACTOR_MAX_ITERATIONS } from "../loop-defaults";
import { iterationProgress } from "../step-progress";
import { runTurnLoop } from "../turn-loop/turn";
import { actorTurnContext } from "./context";
import { describeNameCollision } from "./identity";
import { visibleStageItemsForActor } from "./observed-stage";
import { createPlanSession, describePlanProgress, describeSegmentLock } from "./plan-session";
import { renderActorTurnInput } from "./prompt";
import { buildIterationHint } from "./prompt-hints";
import { ACTOR_TOOL_NAMES } from "./tool-names";
import {
  buildActorLookStageTool,
  buildFinishActorTurnTool,
  buildGetSelfDetailTool,
  buildGetSelfTool,
  buildGetVisitedStagesTool,
  buildQueryTool,
  buildRecallRouteTool,
  buildRecallSelfTool,
  buildRecognizeIdentityTool,
  describeKnowledgeResults,
  describePersonalKnowledgeResults,
  describeSelf,
  describeSelfDetail,
  describeStageForActor,
  describeVisitedStages,
  parseKeywords,
  parseLookStage,
  parseRecallRoute,
  parseRecognizeIdentity,
  parseSelfDetail,
  parseSelfSections,
} from "./tools";

export type AgentTurnOptions = {
  maxIterations?: number;
  logger?: Logger;
  /** 开发期临时指示：只拼进这次任务提示词，不写记忆、不进计划。 */
  hint?: string;
  /** 真实 RAG provider；所有 actor 都能用 query 检索，测试可注入假 provider。 */
  knowledgeProvider?: EmbeddingProvider;
  /** 阶段回调：规划阶段按迭代上报，落账与落账之后的结算由编排层上报。 */
  onStep?: TurnStepReporter;
  /**
   * 上层预先开好的回合轨迹；不给就自己开一条。
   *
   * 同一个 `turnId` 下才能把这一回合之外的记录（如推进对账）挂到同一份回合轨迹上，
   * 否则它们会变成一条没有回合边界的孤立轨迹。
   */
  trace?: TraceContext;
};

/** actor agent 规划段的结果：成功时带执行上下文，校验不过带拒绝原因。 */
export type AgentActorPlanBuild = {
  ok: boolean;
  gameId: string;
  subject: { id: string; name: string };
  plan: ActorPlan;
  loopSuccess: boolean;
  trace: TraceContext | undefined;
  meta?: TurnPlanMeta;
  rejection?: string;
  rejectionCode?: string;
};

/**
 * actor agent 回合的规划段：跑 loop、整理计划并对当期世界校验；不落账、不推时刻。
 *
 * 校验不过照旧写拒绝记忆与轨迹，返回 `ok: false`；成功时 meta 就是这份计划的执行上下文。
 */
export async function buildAgentActorPlan(
  db: Database,
  gameRef: string,
  actorRef: string,
  service: ChatCompletionService,
  options: AgentTurnOptions = {},
): Promise<AgentActorPlanBuild> {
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
  const maxIterations = options.maxIterations ?? DEFAULT_ACTOR_MAX_ITERATIONS;

  const trace =
    options.trace ??
    createTurnTrace({
      game: state.game,
      user: state.game.ownerUsername,
      turnKind: "actor",
    });
  await traceEvent(trace, {
    event: "turn_start",
    label: current.actor.name,
    actorId: current.actor.id,
    actorName: current.actor.name,
    stageId: current.stage.id,
    stageName: current.stage.name,
    contentVersion: state.game.contentVersion,
    turnClock: state.game.turnClock,
    at: state.game.turnClock + 1,
  });

  const context = actorTurnContext(state, current);
  const session = createPlanSession();
  const recalledKnowledge: KnowledgeRecall[] = [];
  const recordKnowledgeRecall = (
    scope: KnowledgeRecall["scope"],
    results: readonly RagSearchResult[],
  ) => {
    const entries = results.map((result) => {
      const category = result.metadata.category;
      return {
        content: result.content,
        contentHash: result.contentHash,
        category: typeof category === "string" ? category : "",
      };
    });
    if (entries.length > 0) {
      recalledKnowledge.push({ scope, entries });
    }
  };
  // 落账与推理共用同一份可选参数；`exactOptionalPropertyTypes` 下只能逐项挑出有值的，
  // 所以先组装一次，避免两处各写一串三元展开而漏掉某一项。
  const optional = {
    ...(options.logger ? { logger: options.logger } : {}),
    ...(trace ? { trace } : {}),
  };

  // 世界知识检索对所有 actor 开放；返回范围由知识标签决定，命中条目随落账写入检索记忆。
  const queryTool = buildQueryTool();
  const recallSelfTool = buildRecallSelfTool();
  const knowledgeProvider = options.knowledgeProvider ?? sharedEmbeddingProvider();
  const lookStageTool = buildActorLookStageTool(
    context.targets,
    visibleStageItemsForActor(current, context.others).map(itemChoiceOf),
  );
  const getSelfTool = buildGetSelfTool();
  const getSelfDetailTool = buildGetSelfDetailTool(
    context.ownItems,
    current.actor.statusEffects.map((statusEffect) => statusEffect.name),
  );
  const getVisitedStagesTool = buildGetVisitedStagesTool();
  const recallRouteTool = buildRecallRouteTool();
  // 目标序号始终可见：既能给新签名起名，也能对已有名字重新记录来更新称呼。
  const recognizeIdentityTool = buildRecognizeIdentityTool(
    context.others.map((actor) => signatureSeqOf(actor.signature.seq)),
  );
  const finishActorTurnTool = buildFinishActorTurnTool();
  const lookupAndMemoryTools = [
    lookStageTool,
    getSelfTool,
    getSelfDetailTool,
    getVisitedStagesTool,
    recallRouteTool,
    queryTool,
    recallSelfTool,
    recognizeIdentityTool,
  ];
  const actionTools = context.allowed.map((kind) => ({
    kind,
    tool: ACTOR_ACTIONS[kind].buildTool(context),
  }));

  let routeWorld: RouteWorld | undefined;
  const routeWorldOnce = () => (routeWorld ??= routeWorldFromState(state, current));

  const actionHandlers = Object.fromEntries(
    context.allowed.map((kind) => [
      kind,
      (args: Record<string, unknown>) => {
        session.addAction(ACTOR_ACTIONS[kind].parse(args));
        return `${kind} 已加入计划。${describeSegmentLock(session.lockedSegmentClass)}${describePlanProgress(session.draft)}`;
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
    // 同一个目标序号重复记时后一次覆盖前一次：既不重复写记忆，也不用额外条数上限。
    const outcome = session.addIdentity(binding);
    return outcome === "updated"
      ? `目标序号 ${binding.targetSignatureSeq} 的名字已更新${note}`
      : `名字已加入计划${note}`;
  };

  const loop = await runTurnLoop(
    {
      site: "actor-turn",
      name: current.actor.name,
      inputMessage: renderActorTurnInput(context, maxIterations, options.hint),
      messages: memory.messages,
      tools: [...lookupAndMemoryTools, ...actionTools.map(({ tool }) => tool), finishActorTurnTool],
      handlers: {
        [lookStageTool.function.name]: (args) =>
          describeStageForActor(state, current, parseLookStage(args)),
        [getSelfTool.function.name]: (args) =>
          describeSelf(current.actor, state.world.gameplayRules, parseSelfSections(args)),
        [getSelfDetailTool.function.name]: (args) =>
          describeSelfDetail(current.actor, parseSelfDetail(args), state.world.gameplayRules),
        [getVisitedStagesTool.function.name]: () =>
          describeVisitedStages(state, current.actor.id, current.stage.id),
        [queryTool.function.name]: async (args: Record<string, unknown>) => {
          const keywords = parseKeywords(args);
          // collection 为空 = 这个世界没入库（或换了内容版本），与“查得到但没这条”区分开，
          // 免得把空结果当成事实不存在。
          const collection = worldCollection(state.world.key, state.game.contentVersion);
          const results = await searchDocuments(db, knowledgeProvider, collection, keywords, {
            topK: DEFAULT_RAG_TOP_K,
            access: current.actor.knowledgeAccess,
          });
          if (results.length === 0 && (await countCollection(db, collection)) === 0) {
            return `# 世界知识检索\n检索词：${keywords}\n（这个世界没有可检索的知识）`;
          }
          recordKnowledgeRecall("world", results);
          return describeKnowledgeResults(keywords, results);
        },
        [recallSelfTool.function.name]: async (args: Record<string, unknown>) => {
          const keywords = parseKeywords(args);
          const collection = personalCollection(
            state.world.key,
            state.game.contentVersion,
            current.actor.key,
          );
          const results = await searchDocuments(db, knowledgeProvider, collection, keywords, {
            topK: DEFAULT_RAG_TOP_K,
          });
          recordKnowledgeRecall("personal", results);
          return describePersonalKnowledgeResults(keywords, results);
        },
        ...actionHandlers,
        [recallRouteTool.function.name]: (args) => {
          const resolution = resolveRouteQuestion(state, current, parseRecallRoute(args));
          if (!resolution.ok) {
            // 失败的回忆也要进认知：同一回合内同一句问题只记一次。
            session.noteRouteFailure(resolution.failure);
            return `# 路线\n${describeRouteFailure(routeWorldOnce(), resolution.failure)}`;
          }
          // 本回合里同一条问题只记一次：重复调用只回话，不重复写记忆。
          session.noteRoute(resolution.query);
          return `# 路线\n${describeRoute(routeWorldOnce(), resolution.query)}`;
        },
        [recognizeIdentityTool.function.name]: (args) => addIdentity(args),
        [finishActorTurnTool.function.name]: () => {
          session.finish();
          return "计划已终结";
        },
      },
      service,
    },
    [finishActorTurnTool],
    {
      maxIterations,
      ...iterationProgress(options.onStep),
      iterationHint: ({ iteration, maxIterations: total }) =>
        buildIterationHint({
          iteration,
          maxIterations: total,
          finishTurn: finishActorTurnTool.function.name,
          draft: session.draft,
          lockedSegmentClass: session.lockedSegmentClass,
        }),
      // 暂存了动作段后只保留同类动作工具与对话/查询：约束由工具表体现，不靠模型记住。
      toolsForIteration: () => {
        const locked = session.lockedSegmentClass;
        if (locked === null) {
          return undefined;
        }
        return [
          ...lookupAndMemoryTools,
          ...actionTools
            .filter(({ kind }) => isDialogueKind(kind) || actionClassOf(kind) === locked)
            .map(({ tool }) => tool),
          finishActorTurnTool,
        ];
      },
      loopId: randomUUID(),
      ...optional,
    },
  );

  // 未终结的草稿整份作废，本回合按一次 wait 兜底，并把原因写进记忆。
  const draft = session.draft;
  const staged =
    draft !== null &&
    (draft.actions.length > 0 ||
      (draft.identities?.length ?? 0) > 0 ||
      (draft.routes?.length ?? 0) > 0 ||
      (draft.routeFailures?.length ?? 0) > 0);
  const submitted: ActorPlan = session.plan ?? { actions: [{ kind: "wait" }] };
  const waitFallbackNote =
    session.plan !== null
      ? undefined
      : staged
        ? `本回合没有调用 ${ACTOR_TOOL_NAMES.finishTurn}，暂存的行动与认知已作废，按 wait 兜底。`
        : EMPTY_PLAN_NOTE;
  const canonical = canonicalizeActorPlan(submitted, {
    loopSuccess: loop.success,
    ...(waitFallbackNote === undefined ? {} : { waitFallbackNote }),
  });
  const plan = canonical.plan ?? { actions: [{ kind: "wait" }] };
  await traceEvent(trace, { event: "plan", actions: plan.actions });
  const validated = await validateActorPlan(db, state.game.id, current.actor.id, plan, {
    trace,
    ...(recalledKnowledge.length === 0 ? {} : { knowledgeRecalls: recalledKnowledge }),
  });
  if (!validated.ok) {
    await traceEvent(trace, { event: "turn_end", ok: false, loopSuccess: loop.success });
    return {
      ok: false,
      gameId: state.game.id,
      subject: { id: current.actor.id, name: current.actor.name },
      plan,
      loopSuccess: loop.success,
      trace,
      ...(validated.rejection === undefined ? {} : { rejection: validated.rejection }),
      ...(validated.rejectionCode === undefined ? {} : { rejectionCode: validated.rejectionCode }),
    };
  }
  return {
    ok: true,
    gameId: state.game.id,
    subject: { id: current.actor.id, name: current.actor.name },
    plan,
    loopSuccess: loop.success,
    trace,
    meta: {
      control: "agent",
      loopSuccess: loop.success,
      ...(trace ? { traceTurnId: trace.turnId } : {}),
      ...(canonical.waitFallbackNote === undefined
        ? {}
        : { waitFallbackNote: canonical.waitFallbackNote }),
      ...(canonical.orderNote === undefined ? {} : { orderNote: canonical.orderNote }),
      ...(recalledKnowledge.length === 0 ? {} : { knowledgeRecalls: recalledKnowledge }),
    },
  };
}

/**
 * 一个 actor 的一回合，由引擎自己决定：建计划 → 存 plan → 消费落账。
 *
 * 只到落账为止；词缀、效果结算、外观与死亡宣布归 `game-ops`（`advanceAgentTurns`）。
 * 玩家接管的 actor 走 `submitPlayerTurn`，这里直接拒。
 */
export async function runAgentTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  service: ChatCompletionService,
  options: AgentTurnOptions = {},
): Promise<ActorTurnResult> {
  const built = await buildAgentActorPlan(db, gameRef, actorRef, service, options);
  if (!built.ok) {
    return {
      ...(await readTurnDelivery(db, built.gameId)),
      ok: false,
      plan: built.plan,
      loopSuccess: built.loopSuccess,
      needsStage: false,
    };
  }
  const planId = randomUUID();
  await insertTurnPlan(db, {
    id: planId,
    gameId: built.gameId,
    kind: "actor",
    subjectId: built.subject.id,
    subjectName: built.subject.name,
    status: "ready",
    plan: built.plan,
    meta: built.meta ?? {},
  });
  try {
    const plan = await readReadyTurnPlan<ActorPlan>(db, {
      gameId: built.gameId,
      planId,
      kind: "actor",
      subjectId: built.subject.id,
    });
    const applied = await applyActorPlan(
      db,
      built.gameId,
      built.subject.id,
      plan,
      built.loopSuccess,
      {
        ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
        ...(built.trace === undefined ? {} : { trace: built.trace }),
        tracePlan: false,
        consumePlanId: planId,
        ...(built.meta?.waitFallbackNote === undefined
          ? {}
          : { waitFallbackNote: built.meta.waitFallbackNote }),
        ...(built.meta?.orderNote === undefined ? {} : { orderNote: built.meta.orderNote }),
        ...(built.meta?.knowledgeRecalls === undefined
          ? {}
          : { knowledgeRecalls: built.meta.knowledgeRecalls }),
      },
    );
    await traceEvent(built.trace, {
      event: "turn_end",
      ok: applied.ok,
      loopSuccess: built.loopSuccess,
    });
    return {
      ...(await readTurnDelivery(db, built.gameId)),
      ok: applied.ok,
      plan: applied.plan,
      loopSuccess: built.loopSuccess,
      needsStage: applied.needsStage ?? false,
      ...(applied.stage == null ? {} : { stage: applied.stage }),
      ...(applied.killed === undefined ? {} : { killed: applied.killed }),
      ...(applied.appearanceDue === undefined ? {} : { appearanceDue: applied.appearanceDue }),
      ...(applied.appearanceVictims === undefined
        ? {}
        : { appearanceVictims: applied.appearanceVictims }),
      ...(applied.affixFollowUps === undefined ? {} : { affixFollowUps: applied.affixFollowUps }),
    };
  } catch (error) {
    await removeTurnPlan(db, built.gameId, planId);
    throw error;
  }
}
