/**
 * 服务端可驱动的操作：建局、读状态、调试接管、玩家动作、回合推进。
 *
 * CLI 与 HTTP 共用这一层，只有参数形状与输出封装不同。这里刻意不含文件落盘
 * （快照 / 记忆导出 / 回顾落盘），那是 `var/` 文件的入口，见 `game-ops/var-files.ts`。
 */

import type { EmbeddingProvider } from "@ai-trpg/embedding/types";
import type { ContentPack } from "../content-pack";
import type { Database } from "../db/pool";
import { findActorByName, findActorByRef } from "../game/actor-state/locate";
import { visitedStagesForActor } from "../game/actor-state/visit";
import { runAgentTurn } from "../game/agents/actor-turn/turn";
import { runAffixPhase } from "../game/agents/affixes/run";
import { runStageTurn } from "../game/agents/stage-turn/turn";
import { runStatusEffectSettlement } from "../game/agents/status-effect-settlement/run";
import { applyWorldPlan } from "../game/agents/world-turn/arbitrate";
import { runWorldTurn } from "../game/agents/world-turn/turn";
import { closeGame } from "../game/close-game";
import { createGame } from "../game/create-game";
import { GameError } from "../game/errors";
import { getGameState, getGameStateSlice, readTurnDelivery } from "../game/game-state";
import { signatureSeqOf, stageSeqOf } from "../game/kernel/addressing/refs";
import type { AffixFollowUp } from "../game/kernel/affixes";
import type { MessageAudience } from "../game/kernel/audience";
import { messageAudienceOf } from "../game/kernel/audience";
import type { DeathReport } from "../game/kernel/death";
import type {
  ActorTurnResult,
  GameState,
  GameStateSlice,
  StageTurnResult,
  WorldTurnResult,
} from "../game/kernel/game-state";
import type { ActorPlan } from "../game/kernel/plan/actor";
import type { RoundState } from "../game/kernel/round";
import type { MessageState } from "../game/kernel/world-state";
import { isAlive } from "../game/lookup";
import { nameAuditEnabled, nameAuditSince } from "../game/name-audit/config";
import { auditTurnNameLeaks } from "../game/name-audit/report";
import { releaseActorControl, takeActorControl } from "../game/persistence/actor-controls";
import {
  getGameMessage,
  latestMessageSequence,
  listGameMessages,
} from "../game/persistence/game-messages";
import {
  abandonGameRow,
  bumpGameVersion,
  deleteGameRow,
  getGameMeta,
} from "../game/persistence/games";
import type { PlayerTurnRequest } from "../game/player/request";
import { submitPlayerTurn } from "../game/player/turn";
import { readLatestRound, readRound } from "../game/round/read";
import { dispatchFacts } from "../game/round/snapshot";
import { recordEmptyTurnInRound } from "../game/round/turns";
import {
  appearanceNeedsUpdate,
  runStatusEffectPhase,
  type StatusEffectTickResult,
} from "../game/status-effects/tick";
import { parseWorldContent } from "../game/world-definition";
import type { World } from "../game/world-definition/types";
import { JobStore } from "../jobs/store";
import { ACTIVE_JOB_STATUSES } from "../jobs/types";
import type { Logger } from "../logging";
import { sharedEmbeddingProvider } from "../rag/embeddings";
import {
  ensureKnowledgeBase,
  ensureSpeechExamples,
  personalCollection,
  speechCollection,
  worldCollection,
} from "../rag/knowledge";
import { createTurnTrace, type TraceContext, traceEvent } from "../var-files/trace";
import {
  refreshAppearanceAfterStatusEffects,
  refreshAppearanceForStageStatusEffects,
  refreshAppearanceForVictims,
  refreshTurnAppearance,
} from "./appearance";
import { tryEnqueueCorpseTasks } from "./corpse-jobs";
import { settleTurnDeaths } from "./death-after-turn";
import type { LlmServices, TurnServices } from "./services";

// ---------------------------------------------------------------- 建局与读取

export type CreateGameOpInput = {
  username: string;
  world: World;
  /** 内容包知识库；有则建局前按需同步，缺省视为没有知识库。 */
  knowledge?: ContentPack["knowledge"];
  personalKnowledge?: ContentPack["personalKnowledge"];
  speechExamples?: ContentPack["speechExamples"];
  /** 写入 `vector_documents.source` 的来源标记。 */
  knowledgeSource?: string;
  name?: string;
  slug?: string;
};

export type CreateGameOpOptions = {
  logger?: Logger;
  /** 知识库同步 provider；缺省用进程内共享的 HTTP provider。 */
  knowledgeProvider?: EmbeddingProvider;
};

/** 建局前按需同步内容包提供的知识库与例句库。 */
async function ensureGameKnowledge(
  db: Database,
  input: CreateGameOpInput,
  options: CreateGameOpOptions,
): Promise<void> {
  const personalEntries = Object.entries(input.personalKnowledge ?? {});
  const speechEntries = Object.entries(input.speechExamples ?? {});
  if (!input.knowledge && personalEntries.length === 0 && speechEntries.length === 0) {
    return;
  }
  const provider = options.knowledgeProvider ?? sharedEmbeddingProvider();
  const source = input.knowledgeSource ?? `game-create:${input.world.key}`;
  const { key, contentVersion } = input.world;
  const syncOne = async (
    collection: string,
    knowledge: ContentPack["knowledge"],
    syncSource: string,
    docType: string,
  ) => {
    const result = await ensureKnowledgeBase(db, provider, collection, knowledge, {
      source: syncSource,
      docType,
    });
    if (result.action === "indexed") {
      options.logger?.info(
        `知识库已按需同步：${collection}（写入 ${result.written}，清理 ${result.removed}）`,
      );
    }
  };
  if (input.knowledge) {
    await syncOne(worldCollection(key, contentVersion), input.knowledge, source, "knowledge");
  }
  for (const [actorKey, knowledge] of personalEntries) {
    await syncOne(
      personalCollection(key, contentVersion, actorKey),
      knowledge,
      `${source}:${actorKey}`,
      "personal_knowledge",
    );
  }
  for (const [actorKey, examples] of speechEntries) {
    const collection = speechCollection(key, contentVersion, actorKey);
    const result = await ensureSpeechExamples(db, provider, collection, examples, {
      source: `${source}:${actorKey}`,
      docType: "speech_example",
    });
    if (result.action === "indexed") {
      options.logger?.info(
        `例句库已按需同步：${collection}（写入 ${result.written}，清理 ${result.removed}）`,
      );
    }
  }
}

/** 建局：校验 world、按需同步知识库、落库并导出 system prompt；同步失败时不建局。 */
export async function createGameOp(
  db: Database,
  input: CreateGameOpInput,
  options: CreateGameOpOptions = {},
): Promise<{ state: GameState }> {
  const world = parseWorldContent(input.world);
  await ensureGameKnowledge(db, { ...input, world }, options);
  const state = await createGame(
    db,
    {
      username: input.username,
      world,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.slug === undefined ? {} : { slug: input.slug }),
    },
    options,
  );
  return { state };
}

export async function readGameState(db: Database, gameRef: string): Promise<{ state: GameState }> {
  return { state: await getGameState(db, gameRef) };
}

export type CloseGameOpInput = {
  /** 运维关闭原因；局主不可见。 */
  reason: string;
};

/**
 * 运维关闭一局：生命周期唯一的控制面入口。
 *
 * 放在控制面而不是回合里：它不推进世界，只标记「这一局到此为止」。
 * 关闭对局主静默；只写 games 行与版本，不写事件、不写记忆。
 */
export async function closeGameOp(
  db: Database,
  gameRef: string,
  input: CloseGameOpInput & { closedBy: string },
): Promise<{ closed: boolean }> {
  const game = await getGameMeta(db, gameRef);
  return closeGame(db, game.id, {
    reason: input.reason,
    closedBy: input.closedBy,
  });
}

/** 局主放弃存档：保留数据，从局主的局列表与入口隐藏；有活跃作业时拒绝。 */
export async function abandonGameOp(
  db: Database,
  gameRef: string,
): Promise<{ abandoned: boolean }> {
  const game = await getGameMeta(db, gameRef);
  if (game.abandonedAt !== null) {
    return { abandoned: false };
  }
  const activeJob = (
    await new JobStore(db).list({
      gameId: game.id,
      statuses: ACTIVE_JOB_STATUSES,
      limit: 1,
    })
  )[0];
  if (activeJob !== undefined) {
    throw new GameError(
      "invalid_state",
      `这一局还有活跃作业在跑（${activeJob.kind}），等终态或用 job-cancel 收尾后再放弃`,
    );
  }
  return db.transaction(async (tx) => {
    const now = new Date();
    const abandoned = await abandonGameRow(tx, game.id, now);
    if (!abandoned) {
      return { abandoned };
    }
    await bumpGameVersion(tx, game.id, now);
    return { abandoned };
  });
}

/** 删局：一行级联清场，不留归档。只对运维开放，判定在路由层。 */
export async function deleteGameOp(
  db: Database,
  gameRef: string,
): Promise<{ deleted: string; slug: string }> {
  const game = await getGameMeta(db, gameRef);
  if (!(await deleteGameRow(db, game.id))) {
    throw new GameError("invalid_state", `游戏状态已变，请重读: ${gameRef}`);
  }
  return { deleted: game.id, slug: game.slug };
}

/** 事件流：只给游标与新消息，不带活状态。 */
export async function readGameMessages(
  db: Database,
  gameRef: string,
  query: { after?: number; limit?: number } = {},
): Promise<{ messages: MessageState[]; messageCursor: number }> {
  const game = await getGameMeta(db, gameRef);
  const [messages, messageCursor] = await Promise.all([
    listGameMessages(db, game.id, { afterSequence: query.after, limit: query.limit }),
    latestMessageSequence(db, game.id),
  ]);
  return { messages, messageCursor };
}

export async function readGameMessage(
  db: Database,
  gameRef: string,
  sequence: number,
): Promise<{ message: MessageState; audience: MessageAudience }> {
  const game = await getGameMeta(db, gameRef);
  const message = await getGameMessage(db, game.id, sequence);
  if (message === null) {
    throw new GameError("not_found", `没有这条公共事件: #${sequence}`);
  }
  return { message, audience: messageAudienceOf(message.kind) };
}

/**
 * 一个舞台的在场名单：世界状态，不是观看者投影。
 *
 * 定位用 id，名字是真名，隐匿者也在名单里——遮蔽由读的一方做。
 */
export type StageRoster = {
  id: string;
  name: string;
  stageSeq: number;
  actors: { id: string; name: string; signatureSeq: number; concealed: boolean }[];
};

/** 按舞台列出此刻在场的人。 */
export type GameStageMap = { stages: StageRoster[] };

/**
 * 按舞台列此刻在场的人：只读，不装配事件流。
 *
 * 带 id 而不只是名字：编排要拿它决定「推哪个舞台」，按名字找会在同名角色上翻错舞台。
 */
export async function readStageMap(db: Database, gameRef: string): Promise<GameStageMap> {
  const state = await getGameStateSlice(db, gameRef);
  return {
    stages: state.world.stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      stageSeq: stageSeqOf(stage.seq),
      actors: stage.actors.map((actor) => ({
        id: actor.id,
        name: actor.name,
        signatureSeq: signatureSeqOf(actor.signature.seq),
        concealed: actor.concealed,
      })),
    })),
  };
}

export async function readVisitedStages(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<{
  actor: { id: string; name: string };
  visited: { stageId: string; name: string }[];
}> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  return {
    actor: { id: actor.id, name: actor.name },
    visited: visitedStagesForActor(state, actor.id).map((stage) => ({
      stageId: stage.id,
      name: stage.name,
    })),
  };
}

// ---------------------------------------------------------------- 调试接管与玩家动作

/**
 * 开发期调试：临时把某位角色的回合交给玩家端（例如用 `player-*` 直接触发 agent 控制的角色），不是游戏机制。
 */
export async function takeControlOp(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<Record<string, unknown>> {
  return { result: await takeActorControl(db, gameRef, actorRef) };
}

export async function releaseControlOp(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<Record<string, unknown>> {
  await releaseActorControl(db, gameRef, actorRef);
  return { result: { released: true } };
}

/**
 * 一次玩家提交就是一个回合：对话段 + 动作段四类之一。
 *
 * 服务注入与 `agent-game` 保持一致：词缀用 `service`，落账之后的结算用
 * `inferenceService`；没有对应工作时下游跳过，不白付一次模型调用。
 */
export async function submitPlayerAction(
  db: Database,
  gameRef: string,
  actorRef: string,
  turn: PlayerTurnRequest,
  services: TurnServices,
): Promise<ActorTurnOutput> {
  // 与点名推进占同一个位置：玩家回合同样整回合跑在写事务之外，两发并发会跑两遍回合。
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  // 期望次序要在回合之前读：推进之后账已经变了，事后再读就不是这一刻的判断。
  const round = await readRound(db, state.game.id);
  const claims = claimAdvances(state.game.id, [actor]);
  const trace = createTurnTrace({
    game: state.game,
    user: state.game.ownerUsername,
    turnKind: "player",
  });
  const auditSince = nameAuditSince();
  try {
    const result = await submitPlayerTurn(db, gameRef, actorRef, turn, {
      ...(services.judge === undefined ? {} : { judge: services.judge }),
      ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
      ...(trace === undefined ? {} : { trace }),
    });
    // 回合顺位那一格由落账层在同一次提交里勾掉（`applyActorPlan`），这里只补后续阶段。
    const settled = await settleAfterCommit(db, state.game.id, {
      actorId: actor.id,
      affixFollowUps: result.affixFollowUps,
      services,
      trace,
    });
    const appearance = await settleTurnAppearance(
      db,
      result.state,
      actor.name,
      result.appearanceDue === true || settled.statusEffectsChangedAppearance,
      services,
      result.appearanceVictims ?? [],
    );
    return {
      ...actorTurnOutput(result),
      ...(appearance.appearanceError === undefined
        ? {}
        : { appearanceError: appearance.appearanceError }),
      ...settledErrors(settled),
      needsStage: result.needsStage || appearance.appearanceNotified === true,
      ...(await settleTurnDeaths(
        db,
        state.game.id,
        { actorId: actor.id, actorName: actor.name, killed: result.killed ?? [] },
        { ...services, ...(trace === undefined ? {} : { trace }) },
      )),
    };
  } finally {
    // 被拒也记：推了谁、该轮到谁，是客户端这一次决定的事实，不因为落账失败而消失。
    if (round !== null) {
      await recordDispatch({ trace, round, actorId: actor.id, actorName: actor.name });
    }
    releaseAdvances(claims);
    // 被拒也补：入队失败或作业失败留下的待收尾尸体靠后续回合重新入队。
    await tryEnqueueCorpseTasks(db, state.game.id, services.logger);
    await auditTurnNames(db, state.game.id, auditSince, services, trace);
  }
}

// ---------------------------------------------------------------- 回合推进

/** 一个 actor 回合的输出，两条入口同形：只带活状态与游标，事件另拉。 */
export type ActorTurnOutput = {
  ok: boolean;
  plan: ActorPlan;
  /** 这一回合的 agent loop 有没有按计划终结；玩家提交的回合没有循环，省略。 */
  loopSuccess?: boolean;
  /** 这次落账后是否需要补一个舞台回合。 */
  needsStage: boolean;
  /** 需要舞台回合时推哪一处；省略为出处。 */
  stage?: { id: string; name: string };
  state: GameStateSlice;
  messageCursor: number;
  deaths?: DeathReport[];
  /** 台词被审核挡下的那部分：`plan` 里已经没有它们。只有玩家提交的回合会填。 */
  dialogueBlocked?: ActorTurnResult["dialogueBlocked"];
  /** 落账之后的缺口：缺的是哪一段、为什么。 */
  appearanceError?: string;
  deathScanError?: string;
  /** 状态效果按时长结算没做成的原因（时长、DOT/HOT、到期移除）；这一段不补跑。 */
  statusEffectsError?: string;
  /** 状态效果的推理端结算没做成的原因；这一段不补跑。 */
  statusEffectSettlementError?: string;
};

export type StageTurnOutput = {
  ok: boolean;
  plan: StageTurnResult["plan"] | WorldTurnResult["plan"];
  loopSuccess: boolean;
  state: GameStateSlice;
  messageCursor: number;
};

/** 落账之后两段的失败原因，有才带。 */
function settledErrors(
  settled: Pick<ActorTurnOutput, "statusEffectsError" | "statusEffectSettlementError">,
): Pick<ActorTurnOutput, "statusEffectsError" | "statusEffectSettlementError"> {
  return {
    ...(settled.statusEffectsError === undefined
      ? {}
      : { statusEffectsError: settled.statusEffectsError }),
    ...(settled.statusEffectSettlementError === undefined
      ? {}
      : { statusEffectSettlementError: settled.statusEffectSettlementError }),
  };
}

/** 回合结果 → 交付形状。 */
export function actorTurnOutput(result: ActorTurnResult): ActorTurnOutput {
  return {
    ok: result.ok,
    plan: result.plan,
    ...(result.loopSuccess === undefined ? {} : { loopSuccess: result.loopSuccess }),
    needsStage: result.needsStage,
    ...(result.stage === undefined ? {} : { stage: result.stage }),
    state: result.state,
    messageCursor: result.messageCursor,
    ...(result.dialogueBlocked === undefined ? {} : { dialogueBlocked: result.dialogueBlocked }),
  };
}

type AfterCommitServices = Partial<
  Pick<TurnServices, "service" | "inferenceService" | "logger" | "onStep">
>;

/**
 * 落账之后的结算：状态效果 → 效果结算 → 词缀。
 *
 * 失败只丢这一段，不回滚已落账的计划；顺序不能换——效果结算要吃状态效果的结果，
 * DOT 也可能在这里打死人，死亡由编排层接着处理。
 */
export async function settleAfterCommit(
  db: Database,
  gameId: string,
  input: {
    actorId: string;
    affixFollowUps?: readonly AffixFollowUp[];
    services: AfterCommitServices;
    trace?: TraceContext;
  },
): Promise<{
  status?: StatusEffectTickResult;
  statusEffectsChangedAppearance: boolean;
  statusEffectsError?: string;
  statusEffectSettlementError?: string;
}> {
  const { actorId, affixFollowUps, services, trace } = input;
  await services.onStep?.("finalizing");
  const statusPhase = await runStatusEffectPhase(db, gameId, actorId, {
    ...(trace === undefined ? {} : { trace }),
    ...(services.logger === undefined ? {} : { logger: services.logger }),
  });
  const status = statusPhase.ok ? statusPhase.status : undefined;
  const settlementPhase =
    status === undefined
      ? undefined
      : await runStatusEffectSettlement(db, gameId, actorId, status, {
          service: services.inferenceService,
          ...(trace === undefined ? {} : { trace }),
          ...(services.logger === undefined ? {} : { logger: services.logger }),
        });
  const statusEffectSettlement = settlementPhase?.ok === true ? settlementPhase.outcome : undefined;
  for (const request of affixFollowUps ?? []) {
    await runAffixPhase(db, gameId, request, services.service, trace, services.logger);
  }
  return {
    ...(status === undefined ? {} : { status }),
    statusEffectsChangedAppearance:
      (status !== undefined && appearanceNeedsUpdate(status)) ||
      statusEffectSettlement?.appearanceChanged === true,
    ...(statusPhase.ok ? {} : { statusEffectsError: statusPhase.reason }),
    ...(settlementPhase?.ok === false
      ? { statusEffectSettlementError: settlementPhase.reason }
      : {}),
  };
}

/** 名字审计窗口：起手取时间，回合收完扫这一段新增的 actor 记忆。 */
export async function auditTurnNames(
  db: Database,
  gameId: string,
  since: Date,
  services: { auditNameLeaks?: boolean; logger?: Logger },
  trace: TraceContext | undefined,
): Promise<void> {
  if (!(services.auditNameLeaks ?? nameAuditEnabled())) {
    return;
  }
  await auditTurnNameLeaks(db, gameId, since, {
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(trace === undefined ? {} : { trace }),
  });
}

/** 回合之后的外观：结算层只交意图，生死门在编排层；连带被脱装的其他角色一并重算。 */
export async function settleTurnAppearance(
  db: Database,
  state: GameStateSlice,
  actorName: string,
  due: boolean,
  services: TurnServices,
  victimIds: readonly string[] = [],
): Promise<{ appearanceError?: string; appearanceNotified?: boolean }> {
  const { actor } = findActorByName(state, actorName);
  const own = await refreshTurnAppearance(
    db,
    state.game.slug,
    actor.name,
    { due, alive: isAlive(actor) },
    {
      service: services.inferenceService,
      ...(services.logger === undefined ? {} : { logger: services.logger }),
    },
  );
  const victimOutcome =
    victimIds.length === 0
      ? {}
      : await refreshAppearanceForVictims(db, state.game.slug, state, victimIds, {
          service: services.inferenceService,
          ...(services.logger === undefined ? {} : { logger: services.logger }),
        });
  const errors = [own.appearanceError, victimOutcome.appearanceError].filter(
    (reason): reason is string => reason !== undefined,
  );
  return {
    ...(errors.length === 0 ? {} : { appearanceError: errors.join("；") }),
    ...(own.appearanceNotified === true || victimOutcome.appearanceNotified === true
      ? { appearanceNotified: true }
      : {}),
  };
}

function stageTurnOutput(result: StageTurnResult): StageTurnOutput {
  return {
    ok: result.ok,
    plan: result.plan,
    loopSuccess: result.loopSuccess,
    state: result.state,
    messageCursor: result.messageCursor,
  };
}

function worldTurnOutput(result: WorldTurnResult): StageTurnOutput {
  return {
    ok: result.ok,
    plan: result.plan,
    loopSuccess: result.loopSuccess,
    state: result.state,
    messageCursor: result.messageCursor,
  };
}

export type AgentAdvanceInput = {
  actors: readonly string[];
  /** 开发期临时指示：只用于这一批 actor 的计划输入，不写记忆、不进计划。 */
  hint?: string;
  /**
   * 客户端组出这次推进时读到世界版本；给了就比对，不一致直接拒。
   *
   * 不是权限检查，而是「别拿旧视图做决定」：推谁由客户端自己算，旧视图算出来的决定
   * 往往是错的——与其让它落账后再纠正，不如在这里打回，让它重读重算。
   */
  expectedVersion?: number;
};

/**
 * 视图过期守卫：客户端读到的那份视图变过就拒，要求重读后再推进。
 *
 * 不是权限，而是「别拿旧视图做决定」。回合作业在**执行开始时**比一次，而不是入队时：
 * 作业可能排队，入队时的版本证明不了执行时还成立。
 */
export async function assertExpectedVersion(
  db: Database,
  gameRef: string,
  expectedVersion: number | undefined,
): Promise<void> {
  if (expectedVersion === undefined) {
    return;
  }
  const game = await getGameMeta(db, gameRef);
  if (expectedVersion !== game.version) {
    throw new GameError(
      "stale_view",
      `视图已过期: 读到的是 version ${expectedVersion}，当前 ${game.version}，重读后再推进`,
    );
  }
}

/** 正在跑的那几个推进：键是「局 + actor id」，同一进程内互斥。 */
const ADVANCING = new Set<string>();

/**
 * 占住这一批推进；任何一个已在跑就直接拒，一个都不占。
 *
 * 模型调用在写事务之外，两发并发都会跑完整个回合：白烧一次调用，还会多记一次数。
 * 两条跑回合的入口共用这份互斥：点名推进与玩家动作，键取 actor 实体而不是名字。
 * 空回合不占位——它只加一，不跑循环。
 * 这里的互斥只在单进程内有效——多进程部署前要换成带过期的租约（落在行动轮上）。
 */
export function claimAdvances(
  gameId: string,
  actors: readonly { readonly id: string; readonly name: string }[],
): string[] {
  const busy = actors.find((actor) => ADVANCING.has(`${gameId}:${actor.id}`));
  if (busy !== undefined) {
    throw new GameError("invalid_state", `actor 正在推进中，稍后重试: ${busy.name}`);
  }
  const keys = actors.map((actor) => `${gameId}:${actor.id}`);
  for (const key of keys) {
    ADVANCING.add(key);
  }
  return keys;
}

export function releaseAdvances(keys: readonly string[]): void {
  for (const key of keys) {
    ADVANCING.delete(key);
  }
}

/** 记一条 `dispatch` 轨迹：回合顺位期望的名次、实际推的名次、是否一致。只记录，不判罚。 */
export async function recordDispatch(input: {
  trace: TraceContext | undefined;
  round: RoundState;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const facts = dispatchFacts(input.round, input.actorId);
  await traceEvent(input.trace, {
    event: "dispatch",
    actorId: input.actorId,
    actorName: input.actorName,
    roundId: input.round.id,
    ...facts,
  });
}

/**
 * 按给定名单逐个推进模型决策的 actor 回合。
 *
 * 不代选目标也没有「全部」开关：顺序、每人一次模型调用、撞上已死或被接管的 actor
 * 直接失败，都由调用方承担；重名去重，其余不筛。回合顺位只是记录，不影响这一回合能不能跑。
 */
export async function advanceAgentTurns(
  db: Database,
  gameRef: string,
  input: AgentAdvanceInput,
  services: TurnServices,
): Promise<{ results: ActorTurnOutput[] }> {
  const options = {
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
    ...(input.hint === undefined ? {} : { hint: input.hint }),
  };
  const game = await getGameMeta(db, gameRef);
  await assertExpectedVersion(db, gameRef, input.expectedVersion);
  const names = [...new Set(input.actors)];
  // 占位要用 actor 实体而不是名字：玩家动作那条路用的是同一把锁。
  const state = await getGameStateSlice(db, gameRef);
  const claims = claimAdvances(
    game.id,
    names.map((name) => findActorByName(state, name).actor),
  );
  try {
    const results: ActorTurnOutput[] = [];
    for (const name of names) {
      const round = await readRound(db, game.id);
      // 轨迹由这里开、交给回合：推进对账要挂在同一个回合上，而不是自成一条孤立记录。
      const trace = createTurnTrace({ game, user: state.game.ownerUsername, turnKind: "actor" });
      const auditSince = nameAuditSince();
      try {
        const result = await runAgentTurn(db, gameRef, name, services.service, {
          ...options,
          ...(trace === undefined ? {} : { trace }),
        });
        const { actor } = findActorByName(result.state, name);
        const settled = await settleAfterCommit(db, game.id, {
          actorId: actor.id,
          affixFollowUps: result.affixFollowUps,
          services,
          trace,
        });
        const appearance = await settleTurnAppearance(
          db,
          result.state,
          actor.name,
          result.appearanceDue === true || settled.statusEffectsChangedAppearance,
          services,
          result.appearanceVictims ?? [],
        );
        results.push({
          ...actorTurnOutput(result),
          ...(appearance.appearanceError === undefined
            ? {}
            : { appearanceError: appearance.appearanceError }),
          ...settledErrors(settled),
          needsStage: result.needsStage || appearance.appearanceNotified === true,
          ...(await settleTurnDeaths(
            db,
            game.id,
            { actorId: actor.id, actorName: actor.name, killed: result.killed ?? [] },
            { ...services, ...(trace === undefined ? {} : { trace }) },
          )),
        });
        if (round !== null) {
          await recordDispatch({ trace, round, actorId: actor.id, actorName: actor.name });
        }
      } finally {
        await tryEnqueueCorpseTasks(db, game.id, services.logger);
        await auditTurnNames(db, game.id, auditSince, services, trace);
      }
    }
    return { results };
  } finally {
    releaseAdvances(claims);
  }
}

export type EmptyTurnInput = { actors: readonly string[]; expectedVersion?: number };

/**
 * 空回合之后要重算外观就得有 LLM；不给只维护时长，外观留到下一次回合。
 *
 * 字段与 `TurnServices` 同名同义。
 */
export type EmptyTurnOptions = Partial<
  Pick<TurnServices, "inferenceService" | "logger" | "deathDispatch">
>;

/** 空回合的回合顺位门：必须有进行中的行动轮，actor 在回合顺位里且尚未走过；给入队与执行共用。 */
export async function assertEmptyTurnTargets(
  db: Database,
  gameId: string,
  actors: readonly { id: string; name: string }[],
): Promise<void> {
  const round = await readRound(db, gameId);
  if (round === null) {
    throw new GameError("invalid_state", "没有进行中的行动轮，不能记空回合");
  }
  for (const actor of actors) {
    const slot = round.slots.find((candidate) => candidate.actorId === actor.id);
    if (slot === undefined) {
      throw new GameError("invalid_action", `actor 不在当前行动轮里: ${actor.name}`);
    }
    if (slot.acted) {
      throw new GameError("invalid_state", `actor 已经走过当前回合顺位: ${actor.name}`);
    }
  }
}

export type EmptyTurnResult = {
  actorName: string;
  counted: boolean;
  /** 是否需要补一次舞台回合（外观变化通知到舞台）。 */
  needsStage: boolean;
  /** 需要舞台回合时表达的那一处。 */
  stage?: { id: string; name: string };
  /** 落账之后的缺口：状态效果结算与推理端补充结算；这两段不补跑。 */
  statusEffectsError?: string;
  statusEffectSettlementError?: string;
};

/**
 * 空回合：这一回合过去了，但没有动作落账，账上仍然留一笔。
 *
 * 只收没有动作可落的格子（死者、回合被拒的兜底）；活人主动跳过走 `wait`。
 * 记的是一条事实——「轮到过他，他没动」——不是替谁编动作。
 */
export async function emptyTurn(
  db: Database,
  gameRef: string,
  input: EmptyTurnInput,
  options: EmptyTurnOptions = {},
): Promise<{ results: EmptyTurnResult[] }> {
  await assertExpectedVersion(db, gameRef, input.expectedVersion);
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const resolved = [...new Set(input.actors)].map((name) => findActorByName(state, name));
  await assertEmptyTurnTargets(
    db,
    state.game.id,
    resolved.map(({ actor }) => actor),
  );
  const results: EmptyTurnResult[] = [];
  for (const { actor, stage } of resolved) {
    const counted = await recordEmptyTurnInRound(db, state.game.id, actor);
    // 空回合也过去了：状态效果按时长结算；死亡 actor 由 tick 自己跳过。
    // 结算与可能要跑的外观重算共用一个回合轨迹。
    const trace = createTurnTrace({
      game: state.game,
      user: state.game.ownerUsername,
      turnKind: "actor",
    });
    const settled = await settleAfterCommit(db, state.game.id, {
      actorId: actor.id,
      services: options,
      trace,
    });
    // DOT 可能在这个空回合里打死人：空回合没有落账那一段，这里补一次宣布与收尾。
    if (settled.status?.alive === false) {
      await settleTurnDeaths(
        db,
        state.game.id,
        { actorId: actor.id, actorName: actor.name, killed: [] },
        { ...options, ...(trace === undefined ? {} : { trace }) },
      );
      results.push({
        actorName: actor.name,
        counted,
        needsStage: false,
        ...settledErrors(settled),
      });
      continue;
    }
    // 效果可能在这个空回合里到期：看得见的东西少了，就要重算并广播。
    let notified = false;
    if (settled.status !== undefined && options.inferenceService !== undefined) {
      const outcome = await refreshAppearanceAfterStatusEffects(
        db,
        state.game.slug,
        actor.name,
        settled.statusEffectsChangedAppearance,
        {
          service: options.inferenceService,
          ...(options.logger === undefined ? {} : { logger: options.logger }),
          trace,
        },
      );
      notified = outcome?.notified === true;
    }
    results.push({
      actorName: actor.name,
      counted,
      needsStage: notified,
      ...settledErrors(settled),
      ...(notified ? { stage: { id: stage.id, name: stage.name } } : {}),
    });
  }
  // 空回合也可能是待收尾任务在入队失败后遇到的下一回合：同样补一次。
  await tryEnqueueCorpseTasks(db, state.game.id, options.logger);
  return { results };
}

export type StageAdvanceInput = { stages: readonly string[] };

/**
 * 按给定名单逐个推进舞台回合。
 *
 * 与 `advanceAgentTurns` 同一套取舍：舞台由名单决定，引擎不代选，也没有「全部」开关；
 * 重复名字去重，名单里每个舞台都真的跑一个回合。一次调用仍然只推这一层，不级联到 world。
 */
export async function advanceStage(
  db: Database,
  gameRef: string,
  input: StageAdvanceInput,
  services: LlmServices,
): Promise<{ results: StageTurnOutput[] }> {
  const options = {
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
  };
  const results: StageTurnOutput[] = [];
  for (const stage of new Set(input.stages)) {
    const result = await runStageTurn(db, gameRef, stage, services.service, options);
    results.push(stageTurnOutput(result));
    await refreshAppearanceForStageStatusEffects(db, result, services);
  }
  return { results };
}

export async function advanceWorld(
  db: Database,
  gameRef: string,
  services: LlmServices,
): Promise<StageTurnOutput> {
  const result = await runWorldTurn(db, gameRef, services.service, {
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
  });
  return worldTurnOutput(result);
}

export type WorldRoundOutput = {
  ok: boolean;
  /** 本轮的世界回合已经收过：没有重复写账，也没有再推进时钟。 */
  skipped: boolean;
  state: GameStateSlice;
  messageCursor: number;
};

/**
 * world 占位回合：行动轮的最后一格，只记一笔并收轮，不跑模型。
 *
 * 真实 world 仲裁仍由 `advanceWorld` 在开发期入口运行；这里只做一次“空计划”落账——
 * 推进时钟、记一条 world 账、把行动轮标记为完成，不写 memory、不写公共事件、不结束游戏。
 *
 * 守卫放在落账前：活人没走完不推；这一轮的世界回合已经收过则幂等跳过（`skipped`）。
 * 占位回合不 bump version，与空 world 计划保持同一口径。
 */
export async function advanceWorldPlaceholder(
  db: Database,
  gameRef: string,
): Promise<WorldRoundOutput> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  // 读最近一个行动轮（含已收轮的）：没有行动轮是错，已经收过是幂等跳过。
  const round = await readLatestRound(db, state.game.id);
  if (round === null) {
    throw new GameError("invalid_state", "没有进行中的行动轮，不能推 world 回合");
  }
  if (round.status === "completed") {
    return { ok: true, skipped: true, ...(await readTurnDelivery(db, state.game.id)) };
  }
  if (!round.worldTurnPending) {
    throw new GameError("invalid_state", "活人还没走完，不能推 world 回合");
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
  const ok = await applyWorldPlan(db, state.game.id, { actions: [] }, true, trace);
  await traceEvent(trace, {
    event: "turn_end",
    ok,
    loopSuccess: true,
    detail: { placeholder: true },
  });
  return { ok, skipped: false, ...(await readTurnDelivery(db, state.game.id)) };
}
