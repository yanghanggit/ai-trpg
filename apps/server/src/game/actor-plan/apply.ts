import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { actors, games, stages, worlds } from "../../db/schema";
import { speechCollection } from "../../rag/knowledge";
import { type TraceContext, traceEvent } from "../../var-files/trace";
import { type ActionResult, type ApplyContext, actionSpec } from "../actions/actor/registry";
import { announceReveal } from "../actions/actor/reveal";
import { TURN_LIMITS } from "../actions/actor/turn-limits";
import type { ResolvedAction } from "../actions/actor/types";
import { concealmentRuleOf, isDialogueKind, turnActionViolation } from "../actions/catalog";
import { GameError } from "../errors";
import type { CommunicationKind, DialogueKind } from "../kernel/actor-action";
import { sanitizeActorFacingText } from "../kernel/addressing/guard";
import type { AddressLookup } from "../kernel/addressing/projection";
import type { AffixFollowUp } from "../kernel/affixes";
import type { DeathTrigger } from "../kernel/death";
import type { ActorPlan } from "../kernel/plan/actor";
import { identityCognitionText } from "../kernel/signature-name";
import { isAlive } from "../lookup";
import { MEMORY_KINDS } from "../memory/kinds";
import {
  buildKnowledgeRecallMessages,
  existingKnowledgeRecallKeys,
  type KnowledgeRecall,
} from "../memory/knowledge-recall";
import { renderSpeechExample, selectSpeechExample } from "../memory/speech-examples";
import { describeMemoryState } from "../memory/state-note";
import { appendMemoryMessages, loadAgentMemory } from "../memory/store";
import { setActorConcealed } from "../persistence/actors";
import { advanceTurnClock } from "../persistence/games";
import { consumeTurnPlanInTx } from "../persistence/plans";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import { upsertSignatureName } from "../persistence/signature-names";
import { recordActorTurn } from "../round/turns";
import { describeRoute, describeRouteFailure } from "../route-recall/describe";
import { loadRouteWorld } from "../route-recall/load";
import { type RuleSnapshot, resolveRuleSnapshot } from "../values/rule-snapshot";
import { isMovementAction } from "./normalize";
import { resolvePlan } from "./resolve";
import { createStageContextCache } from "./stage-context";
import type { ApplyActorPlanResult } from "./types";

/**
 * 计划落账：校验、解析、逐动作落账、写行动事实，全部在一个事务里。
 *
 * 事务外的落账之后各段与外观意图归编排层（`game-ops`）：那一端要调 LLM，
 * 失败不能回滚这次行动，所以必须先提交再补。
 */

/** 有台词的沟通动作；只有它们带 `dialogue` 元数据。 */
const SPOKEN_KINDS: ReadonlySet<string> = new Set<CommunicationKind>([
  "say",
  "whisper",
  "announce",
  "call",
]);

/** 台词动作的行动反馈也带结构化台词信息；其他动作没有台词。 */
function dialogueFeedbackMetadata(action: ResolvedAction): {
  communicationKind?: CommunicationKind;
  dialogue?: string;
} {
  if (!SPOKEN_KINDS.has(action.kind)) {
    return {};
  }
  return {
    communicationKind: action.kind as CommunicationKind,
    dialogue: (action.action as { message: string }).message,
  };
}

/** 扁平调度：按 kind 查表，没有分类层。 */
async function applyResolvedAction(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedAction,
  now: Date,
  address: AddressLookup,
  ambush: boolean,
  rules: RuleSnapshot,
  trace?: TraceContext,
): Promise<ActionResult> {
  const context: ApplyContext = {
    executor,
    gameId,
    actorRow,
    now,
    address,
    ...(ambush ? { ambush: true } : {}),
    rules,
    ...(trace ? { trace } : {}),
  };
  return actionSpec(resolved.kind).apply(context, resolved);
}

/** 认知与检索记载只记结论/条目，不拼「落账后的状态」。 */
const NON_CARRIER_KINDS: readonly string[] = [
  MEMORY_KINDS.identityUpdate,
  MEMORY_KINDS.routeRecall,
  MEMORY_KINDS.routeFailed,
  MEMORY_KINDS.worldKnowledgeRecall,
  MEMORY_KINDS.personalKnowledgeRecall,
  MEMORY_KINDS.speechExample,
];

/**
 * 认知与检索记载不随现场漂移；`# 当时` 记的是舞台、在场者与可交互物，拼在它们后面
 * 只会误导。时刻由记忆层统一盖在每条消息上，正文自己不再拼一遍现场。
 */
function isNonCarrierKind(metadata: Record<string, unknown>): boolean {
  const kind = metadata.kind;
  return typeof kind === "string" && NON_CARRIER_KINDS.includes(kind);
}

/** 落账事务的选项：拒绝原因与附注由调用方整理好后传入。 */
export type ActorPlanTxOptions = {
  trace?: TraceContext;
  knowledgeRecalls?: readonly KnowledgeRecall[];
  rejection?: string;
  waitFallbackNote?: string;
  orderNote?: string;
  consumePlanId?: string;
};

/**
 * 落账一个 actor 计划：一个事务，失败或拒绝整份丢弃。
 *
 * 拒绝也写进自己的记忆（带当时状态），因为「这回合没成」对 actor 是事实。
 */
export async function applyActorPlanTransaction(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan | null,
  options: ActorPlanTxOptions = {},
): Promise<Omit<ApplyActorPlanResult, "plan">> {
  return runActorPlanTransaction(db, gameId, actorId, plan, options, true);
}

/** 当期校验：与落账同一套检查、同一份拒绝记忆，但不写世界、不推时刻。 */
export async function validateActorPlanTransaction(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan | null,
  options: Omit<ActorPlanTxOptions, "consumePlanId" | "waitFallbackNote" | "orderNote"> = {},
): Promise<Omit<ApplyActorPlanResult, "plan">> {
  return runActorPlanTransaction(db, gameId, actorId, plan, options, false);
}

async function runActorPlanTransaction(
  db: Database,
  gameId: string,
  actorId: string,
  plan: ActorPlan | null,
  options: ActorPlanTxOptions,
  apply: boolean,
): Promise<Omit<ApplyActorPlanResult, "plan">> {
  const { trace, knowledgeRecalls, rejection, waitFallbackNote, orderNote, consumePlanId } =
    options;
  const affixFollowUps: AffixFollowUp[] = [];
  return db.transaction(async (tx) => {
    const [game] = await tx.select().from(games).where(eq(games.id, gameId)).limit(1).for("update");
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${gameId}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能继续行动: ${game.status}`);
    }
    if (consumePlanId !== undefined) {
      await consumeTurnPlanInTx(tx, {
        gameId,
        planId: consumePlanId,
        kind: "actor",
        subjectId: actorId,
      });
    }
    const [world] = await tx.select().from(worlds).where(eq(worlds.gameId, gameId)).limit(1);
    if (!world) {
      throw new GameError("invalid_state", `游戏缺少 world: ${gameId}`);
    }
    const rules = resolveRuleSnapshot({ switches: world.gameplayRules ?? undefined });
    const [actorRow] = await tx
      .select({ actor: actors, stage: stages })
      .from(actors)
      .innerJoin(stages, eq(actors.stageId, stages.id))
      .where(and(eq(actors.id, actorId), eq(stages.worldId, world.id)))
      .limit(1);
    if (!actorRow) {
      throw new GameError("not_found", `actor 不存在: ${actorId}`);
    }
    if (!isAlive(actorRow.actor)) {
      throw new GameError("invalid_action", `actor 已死亡: ${actorRow.actor.name}`);
    }
    const memory = await loadAgentMemory(tx, gameId, "actor", actorId);
    if (!memory) {
      throw new GameError("invalid_state", `actor 缺少 memory: ${actorId}`);
    }
    const memoryId = memory.row.id;
    const recallMessages = buildKnowledgeRecallMessages(
      knowledgeRecalls ?? [],
      existingKnowledgeRecallKeys(memory.messages),
    );
    const stageContext = createStageContextCache(tx, gameId, actorRow.actor.id);

    /** 拒绝不落账，状态仍取回合开始时的舞台。 */
    const appendMemoryResult = async (
      content: string,
      metadata: Record<string, unknown>,
    ): Promise<void> => {
      const visibility = await stageContext.visibility(actorRow.stage.id);
      const state = await describeMemoryState(tx, gameId, actorId, world.id, {
        stage: actorRow.stage,
        visibility,
      });
      await appendMemoryMessages(
        tx,
        memoryId,
        [
          ...recallMessages.map((message) => ({ type: "human" as const, ...message })),
          {
            type: "human",
            content: state ? `${content}\n\n${state}` : content,
            metadata,
          },
        ],
        { at: game.turnClock },
      );
    };

    if (rejection !== undefined) {
      const rejectionAddress = (await stageContext.visibility(actorRow.stage.id)).address;
      const rejectionForMemory = sanitizeActorFacingText(
        rejection,
        await stageContext.actorRefs(actorRow.stage.id),
        rejectionAddress,
        [],
      );
      await appendMemoryResult(`# 行动结果\n行动被拒绝：${rejectionForMemory}`, {
        kind: MEMORY_KINDS.actionRejected,
      });
      return { ok: false, rejection, rejectionCode: MEMORY_KINDS.actionRejected };
    }

    if (plan === null) {
      throw new GameError("invalid_state", "缺少行动计划");
    }
    const plannedExtras =
      (plan.identities?.length ?? 0) +
      (plan.routes?.length ?? 0) +
      (plan.routeFailures?.length ?? 0);

    const violation = turnActionViolation(plan.actions);
    if (violation !== undefined) {
      await appendMemoryResult(`# 行动结果\n行动被拒绝：${violation}。`, {
        kind: MEMORY_KINDS.actionRejected,
      });
      return { ok: false, rejection: violation, rejectionCode: MEMORY_KINDS.actionRejected };
    }

    if (plannedExtras > TURN_LIMITS.cognition) {
      const rejection = `本回合最多 ${TURN_LIMITS.cognition} 条认知，实际提交 ${plannedExtras} 条`;
      await appendMemoryResult(`# 行动结果\n行动被拒绝：${rejection}。`, {
        kind: MEMORY_KINDS.actionRejected,
      });
      return { ok: false, rejection, rejectionCode: MEMORY_KINDS.actionRejected };
    }

    let resolved: Awaited<ReturnType<typeof resolvePlan>>;
    try {
      resolved = await resolvePlan(tx, world, actorRow, plan, stageContext.visible);
    } catch (error) {
      if (!(error instanceof GameError)) {
        throw error;
      }
      // 写进记忆的那份要脱敏：CLI/trace 保留名字，actor 记忆只留引用。
      const rejectionAddress = (await stageContext.visibility(actorRow.stage.id)).address;
      const rejectionForMemory = sanitizeActorFacingText(
        error.message,
        await stageContext.actorRefs(actorRow.stage.id),
        rejectionAddress,
        [],
      );
      await appendMemoryResult(`# 行动结果\n行动被拒绝：${rejectionForMemory}`, {
        kind: MEMORY_KINDS.actionRejected,
      });
      return {
        ok: false,
        rejection: error.message,
        rejectionCode: MEMORY_KINDS.actionRejected,
      };
    }

    if (!apply) {
      return { ok: true };
    }

    // 计划通过校验的那一刻推进回合时刻：此后这一回合写的记忆落在新的一刻，而上面被拒的
    // 记忆仍落在旧的一刻。被拒的回合没有落账，时间就不应该过去。
    // 动过 GameState（动作落账，或只改名写 `signatureNames`）才推版本，与回合时刻同一次写。
    const now = new Date();
    const turnClock = await advanceTurnClock(tx, gameId, {
      bumpVersion: resolved.actions.length > 0 || resolved.identities.length > 0,
      now,
    });
    // 顺位那一格与「世界真的变了」在同一次提交里勾掉：断了就都不算，不会出现
    // 「世界变了、人还没走过」—— 那样客户端会让他再动一次。
    // 舞台取 `actorRow` 里那份：它是回合开始时读的，move 还没发生，所以是出手地。
    await recordActorTurn(tx, gameId, actorRow.actor.id, {
      stage: { id: actorRow.stage.id, name: actorRow.stage.name },
      actor: { name: actorRow.actor.name, stageId: actorRow.actor.stageId },
      turnClock,
    });
    const applied: {
      event: "applied";
      actionKind: string;
      feedback: string;
      affectsAppearance?: boolean;
      revealed?: boolean;
    }[] = [];
    const pendingMemory: { content: string; metadata: Record<string, unknown> }[] = [
      ...recallMessages,
    ];
    const killed = new Map<string, DeathTrigger>();
    const appearanceVictims = new Set<string>();
    let needsStage = false;
    let expressStage: { id: string; name: string } | null = null;
    // 落点只随真正搬运 actor 的位移动作改变。
    let finalStage = actorRow.stage;

    for (const [actionIndex, action] of resolved.actions.entries()) {
      const spec = actionSpec(action.kind);
      // 逐动作取当时的舞台地址：动作段的位移动作恒在最后，引用仍按各自舞台算。
      const { address } = await stageContext.visibility(action.stage.id);
      // 隐式前置：隐匿中执行会暴露的动作，先解除隐匿再落账；不占行动名额，也不插入
      // 一条真实的 reveal 动作。动作本身写给舞台时由它的观察承载，只写给目标时补一条
      // 舞台可见的「现身」事实。
      const rule = concealmentRuleOf(action.kind);
      const revealed = actorRow.actor.concealed && rule.reveals;
      if (revealed) {
        await setActorConcealed(tx, actorRow.actor.id, false, now);
        actorRow.actor.concealed = false;
        if (rule.revealEvent) {
          await announceReveal(tx, gameId, actorRow, action.stage, trace);
        }
      }
      const result = await applyResolvedAction(
        tx,
        gameId,
        actorRow,
        action,
        now,
        address,
        revealed,
        rules,
        trace,
      );
      for (const victim of result.appearanceVictims ?? []) {
        appearanceVictims.add(victim);
      }
      if (waitFallbackNote !== undefined && actionIndex === 0 && action.kind === "wait") {
        result.feedback = `${result.feedback}\n\n${waitFallbackNote}`;
      }
      if (orderNote !== undefined && actionIndex === resolved.actions.length - 1) {
        result.feedback = `${result.feedback}\n\n${orderNote}`;
      }
      if (isMovementAction(action)) {
        finalStage = action.targetStage;
      }
      const stagePolicy = spec.needsStage;
      if (
        stagePolicy === undefined ||
        (typeof stagePolicy === "function" ? stagePolicy(result) : stagePolicy)
      ) {
        needsStage = true;
        // 只有显式声明落点的动作才覆盖。
        const declared = spec.expressStage?.(action);
        if (declared !== undefined) {
          expressStage = declared;
        }
      }
      for (const outcome of result.outcomes ?? []) {
        if (outcome.targetDied) {
          killed.set(outcome.actorId, {
            actorId: outcome.actorId,
            stageId: action.stage.id,
            actionIndex,
            kind: action.kind,
          });
        }
      }
      if (revealed) {
        result.feedback = `${result.feedback}\n你从暗处现身了。`;
        await traceEvent(trace, {
          event: "phase",
          name: "concealment",
          status: "ok",
          actorName: actorRow.actor.name,
          detail: { actionKind: action.kind, concealed: false, via: "auto" },
        });
      }
      // 一次行动一条记忆：标题只写一次，多目标的句子并排在同一块里。
      const feedback = `# 行动结果\n${result.feedback}`;
      applied.push({
        event: "applied",
        actionKind: action.kind,
        feedback,
        ...(revealed ? { revealed: true } : {}),
        ...(result.affectsAppearance === undefined
          ? {}
          : { affectsAppearance: result.affectsAppearance }),
      });
      const affixFollowUp = spec.affixFollowUp?.(action, {
        actorId: actorRow.actor.id,
        // 提示词自己排「动作结果」段，交进去的是句子，不带记忆标题。
        defaultFeedback: result.feedback,
        ...(result.staticResult ? { staticResult: result.staticResult } : {}),
      });
      if (affixFollowUp) {
        affixFollowUps.push(affixFollowUp);
      }
      const dialogue = dialogueFeedbackMetadata(action);
      // 台词原文保留原样；只有非台词的反馈才做名字脱敏。
      const feedbackForMemory =
        dialogue.dialogue === undefined
          ? sanitizeActorFacingText(
              feedback,
              await stageContext.actorRefs(action.stage.id),
              address,
              [],
            )
          : feedback;
      pendingMemory.push({
        content: feedbackForMemory,
        metadata: {
          kind: MEMORY_KINDS.actionFeedback,
          ...dialogue,
        },
      });
    }

    // 名字更新：只写自己的记忆，不产生公共事件；与动作同事务，失败整份丢弃。
    for (const identity of resolved.identities) {
      await upsertSignatureName(
        tx,
        {
          gameId,
          observerActorId: actorRow.actor.id,
          signatureId: identity.signatureId,
          name: identity.name,
          note: identity.note,
          source: "self",
          learnedStageId: actorRow.stage.id,
        },
        now,
      );
      pendingMemory.push({
        content: `# 认知\n${identityCognitionText(identity)}`,
        metadata: { kind: MEMORY_KINDS.identityUpdate },
      });
    }
    // 认知两类（回忆路线 / 寻路失败）共用一次窄读。
    // 路线链上的未到访占位依赖它，文案由引擎重算，不采信模型转述的文本。
    const knowledge =
      resolved.routes.length > 0 || resolved.routeFailures.length > 0
        ? await loadRouteWorld(tx, {
            gameId,
            worldId: world.id,
            actorId,
            currentStageId: actorRow.stage.id,
          })
        : undefined;

    // 路线回忆只写自己的记忆：与动作同事务，引擎重算，不采信模型或调用方转述的文本。
    // `routeTo` / `routeToRef` 是压缩回收时的去重键：同一目的地只留最新一条结论。
    if (knowledge) {
      for (const route of resolved.routes) {
        pendingMemory.push({
          content: `# 认知\n${describeRoute(knowledge, route)}`,
          metadata: {
            kind: MEMORY_KINDS.routeRecall,
            routeFrom: route.fromStageId,
            routeTo: route.toStageId,
          },
        });
      }
      // 寻路失败也是一次回忆的结论：“这里我认不出来”。不透露地形，只说输入对不上。
      for (const failure of resolved.routeFailures) {
        pendingMemory.push({
          content: `# 认知\n${describeRouteFailure(knowledge, failure)}`,
          metadata: {
            kind: MEMORY_KINDS.routeFailed,
            ...(failure.fromStageId === undefined ? {} : { routeFrom: failure.fromStageId }),
            routeToRef: failure.toStageRef,
          },
        });
      }
    }

    // 对话类动作落账后注入一条语感参考；不区分控制者。
    const firstDialogue = resolved.actions.find((action) => isDialogueKind(action.kind));
    if (firstDialogue !== undefined) {
      const actionTags = (firstDialogue.action as { tags?: readonly string[] }).tags;
      const example = await selectSpeechExample(tx, {
        collection: speechCollection(world.key, game.contentVersion, actorRow.actor.key),
        actionKind: firstDialogue.kind as DialogueKind,
        messages: memory.messages,
        ...(actionTags === undefined ? {} : { tags: actionTags }),
      });
      if (example !== undefined) {
        pendingMemory.push({
          content: renderSpeechExample(example),
          metadata: {
            kind: MEMORY_KINDS.speechExample,
            hash: example.contentHash,
            actionKind: firstDialogue.kind,
            ...(example.tags === undefined ? {} : { tags: example.tags }),
          },
        });
      }
    }

    // 落账后的状态挂在最后一条行动记忆上；整回合只有认知时不挂。
    const state = await describeMemoryState(tx, gameId, actorId, world.id, {
      stage: finalStage,
    });
    const carrier = [...pendingMemory]
      .reverse()
      .find((message) => !isNonCarrierKind(message.metadata));
    if (carrier && state) {
      carrier.content = `${carrier.content}\n\n${state}`;
    }
    if (pendingMemory.length > 0) {
      await appendMemoryMessages(
        tx,
        memoryId,
        pendingMemory.map((message) => ({ type: "human" as const, ...message })),
        { at: turnClock },
      );
    }

    return {
      ok: true,
      affixFollowUps,
      applied,
      needsStage,
      stage: expressStage,
      ...(killed.size === 0 ? {} : { killed: [...killed.values()] }),
      ...(appearanceVictims.size === 0 ? {} : { appearanceVictims: [...appearanceVictims] }),
    };
  });
}
