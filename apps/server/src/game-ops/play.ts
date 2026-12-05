/**
 * 服务端可驱动的操作：建局、读状态、接管、玩家动作、回合推进。
 *
 * CLI 与 HTTP 共用这一层，只有参数形状与输出封装不同。这里刻意不含文件落盘
 * （快照 / 记忆导出 / 故事落盘），那是调试产物的入口，见 `game-ops/artifacts.ts`。
 */

import type { Database } from "../db/pool";
import { createTurnTrace, type TraceContext, traceEvent } from "../debug/trace";
import {
  type AppearanceOutcome,
  applyWorldPlan,
  closeGame,
  createGame,
  deathTaskError,
  deleteGameRow,
  dispatchFacts,
  ensureDeathTask,
  findActorByName,
  findActorByRef,
  GameError,
  getGameMeta,
  isAlive,
  latestMessageSequence,
  listDeathTasksAwaitingJob,
  listGameMessages,
  markDeathTaskDeclared,
  markDeathTaskFinished,
  type PlayerActionOptions,
  playerAnnounce,
  playerBrawl,
  playerCall,
  playerEquip,
  playerFit,
  playerGive,
  playerHide,
  playerInspect,
  playerLoot,
  playerMove,
  playerPickup,
  playerRecallRoute,
  playerRecognizeIdentity,
  playerReveal,
  playerSay,
  playerSteal,
  playerStrike,
  playerTeleport,
  playerUnequip,
  playerUse,
  playerWait,
  playerWhisper,
  readActionOrder,
  readAdvanceRight,
  readLatestActionOrder,
  rebuildAppearance,
  recordPassTurn,
  refreshAppearanceForEffects,
  refreshCorpseAppearance,
  releaseActorControl,
  runActorTurn,
  runStageTurn,
  runStatusEffectPhase,
  runWorldTurn,
  scanDeathsToSettle,
  settleDeath,
  settleDeathsForAction,
  takeActorControl,
} from "../game";
import { visitedStagesForActor } from "../game/actor-state";
import { getGameState, getGameStateSlice, readTurnDelivery } from "../game/game-state";
import type {
  ActionOrderState,
  ActorPlan,
  ActorTurnResult,
  DeathSettlement,
  DeathTaskState,
  GameState,
  GameStateSlice,
  MessageState,
  StageTurnResult,
  WorldTurnResult,
} from "../game/kernel/types";
import type { World } from "../game/world-definition";
import type { ChatCompletionService } from "../llm/protocol";
import type { Logger } from "../logging";
import { enqueueDeathTask } from "./death-jobs";
import { asList, type PlayerActionRequest } from "./player-action";
import type { LlmServices, TurnServices } from "./services";

// ---------------------------------------------------------------- 建局与读取

export type CreateGameOpInput = {
  username: string;
  world: World;
  name?: string;
  slug?: string;
};

/** 建局：内容来源由调用方解析成 `World`，这里只管落库与导出 system prompt。 */
export async function createGameOp(
  db: Database,
  input: CreateGameOpInput,
  options: { logger?: Logger } = {},
): Promise<{ state: GameState }> {
  const state = await createGame(
    db,
    {
      username: input.username,
      world: input.world,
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
  /** 运维关闭原因；玩家不可见。 */
  reason: string;
};

/**
 * 运维关闭一局：生命周期唯一的控制面入口。
 *
 * 放在控制面而不是回合里：它不推进世界，只标记「这一局到此为止」。
 * 关闭对玩家静默；只写 games 行与版本，不写事件、不写记忆。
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

/** 一个舞台的在场名单：定位用 id，名字只给人看。 */
export type StageRoster = {
  id: string;
  name: string;
  actors: { id: string; name: string }[];
};

/** 按舞台列出此刻在场的人。 */
export type GameStageMap = { stages: StageRoster[] };

/**
 * 按舞台列此刻在场的人：只读投影，不装配事件流。
 *
 * 带 id 而不只是名字：编排要拿它决定「推哪个舞台」，按名字找会在同名角色上翻错舞台。
 */
export async function readStageMap(db: Database, gameRef: string): Promise<GameStageMap> {
  const state = await getGameState(db, gameRef);
  return {
    stages: state.world.stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      actors: stage.actors.map((actor) => ({ id: actor.id, name: actor.name })),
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

// ---------------------------------------------------------------- 接管与玩家动作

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

export type PlayerActionOutput = {
  plan: ActorPlan | null;
  state: ActorTurnResult["state"];
  /** 这次动作之后是否需要补一个舞台回合。 */
  needsStage: boolean;
  /** 回合结束时公共事件流里最大的序号；客户端从这里往后拉新事件。 */
  messageCursor: number;
  death?: DeathSettlement[];
  deathTasks?: DeathTaskState[];
};

/** 玩家动作的统一输出：计划、结算后的活状态，死亡阶段有结果时一并带出。 */
export function playerActionOutput(result: ActorTurnResult): PlayerActionOutput {
  return {
    plan: result.plan,
    state: result.state,
    needsStage: result.needsStage,
    messageCursor: result.messageCursor,
    ...(result.death === undefined ? {} : { death: result.death }),
    ...(result.deathTasks === undefined ? {} : { deathTasks: result.deathTasks }),
  };
}

function reasonOf(action: { reason?: string }): { reason?: string } {
  return action.reason === undefined ? {} : { reason: action.reason };
}

/**
 * 一个已决定的动作走同一份落账路径。
 *
 * 服务注入与 `agent-game` 保持一致：计划阶段用 `service`，结算后的增量阶段用
 * `inferenceService`；不需要推理的动作不传，免得白付一次模型调用。
 *
 * 一次提交就是一个动作、一个回合，成功就在账上留一笔——玩家与 NPC 同样记录。玩家入口
 * 没有「一份计划里连做几件事」的形状，连打这个入口就是几个回合。
 */
export async function submitPlayerAction(
  db: Database,
  gameRef: string,
  actorRef: string,
  action: PlayerActionRequest,
  services: TurnServices,
): Promise<PlayerActionOutput> {
  // 与点名推进占同一个位置：玩家动作同样整回合跑在写事务之外，两发并发会跑两遍回合。
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  // 期望次序要在回合之前读：推进之后账已经变了，事后再读就不是这一刻的判断。
  const order = await readActionOrder(db, state.game.id);
  const claims = claimAdvances(state.game.id, [actor]);
  const trace = createTurnTrace({ game: state.game, turnKind: "player" });
  /** 这一发有没有真的走一步：编辑（换装）落了账，但顺位不动，也不算一次派发。 */
  let dispatched = true;
  try {
    const result = await dispatchPlayerAction(db, gameRef, actorRef, action, services, trace);
    dispatched = !result.ok || result.endedTurn;
    // 被拒的动作走不到这里（落账层直接抛错），所以「回来且 ok」就是「发生过」。
    // 换装编辑不算回合（`endedTurn: false`）：它落了账，但顺位不动。
    // 顺位那一格由落账层在同一次提交里勾掉（`settleActorPlan`），这里只补后续作业。
    if (result.ok && result.endedTurn) {
      await dispatchDeathTasks(db, state.game.id, services.logger, services.deathDispatch);
    }
    return playerActionOutput(result);
  } finally {
    // 被拒也记：推了谁、该轮到谁，是客户端这一次决定的事实，不因为落账失败而消失。
    // 换装编辑不是「推了谁一步」，它只是把这一身改了——顺位那份事实留给交出去的那一次。
    if (order !== null && dispatched) {
      await recordDispatch({ trace, order, actorId: actor.id, actorName: actor.name });
    }
    releaseAdvances(claims);
  }
}

async function dispatchPlayerAction(
  db: Database,
  gameRef: string,
  actorRef: string,
  action: PlayerActionRequest,
  services: TurnServices,
  trace: TraceContext | undefined,
): Promise<ActorTurnResult> {
  // 轨迹跟着回合一整条走：每个 case 只挑自己需要的服务，轨迹统一在这里补上。
  const turnOptions = (needed: PlayerActionOptions = {}): PlayerActionOptions => ({
    ...needed,
    ...(trace === undefined ? {} : { trace }),
    ...(services.deathDispatch === undefined ? {} : { deathDispatch: services.deathDispatch }),
  });
  switch (action.kind) {
    case "say":
      return playerSay(
        db,
        gameRef,
        actorRef,
        {
          message: action.message,
          targetActorRef: action.target,
          ...reasonOf(action),
        },
        turnOptions(),
      );
    case "whisper":
      return playerWhisper(
        db,
        gameRef,
        actorRef,
        {
          message: action.message,
          targetActorRef: action.target,
          ...reasonOf(action),
        },
        turnOptions(),
      );
    case "call":
      return playerCall(
        db,
        gameRef,
        actorRef,
        {
          message: action.message,
          targetActorName: action.target,
          ...reasonOf(action),
        },
        turnOptions(),
      );
    case "announce":
      return playerAnnounce(
        db,
        gameRef,
        actorRef,
        {
          message: action.message,
          ...reasonOf(action),
        },
        turnOptions(),
      );
    case "move":
      return playerMove(db, gameRef, actorRef, { targetStageRef: action.to }, turnOptions());
    case "teleport":
      return playerTeleport(db, gameRef, actorRef, { targetStageRef: action.to }, turnOptions());
    case "wait":
      // 空过也是「交出去」的那一下：攒下的换装编辑就等这一次外观重算，所以它要带推理端。
      return playerWait(
        db,
        gameRef,
        actorRef,
        turnOptions({ inferenceService: services.inferenceService }),
      );
    case "hide":
      return playerHide(db, gameRef, actorRef, turnOptions());
    case "reveal":
      return playerReveal(db, gameRef, actorRef, turnOptions());
    case "strike":
      return playerStrike(
        db,
        gameRef,
        actorRef,
        { targetActorRef: action.target },
        turnOptions({
          service: services.service,
          inferenceService: services.inferenceService,
        }),
      );
    case "brawl":
      return playerBrawl(
        db,
        gameRef,
        actorRef,
        { targetActorRef: action.target },
        turnOptions({ inferenceService: services.inferenceService }),
      );
    case "steal":
      return playerSteal(
        db,
        gameRef,
        actorRef,
        {
          targetActorRef: action.target,
          itemName: action.item,
        },
        turnOptions(),
      );
    case "inspect":
      return playerInspect(db, gameRef, actorRef, { targetActorRef: action.target }, turnOptions());
    case "loot":
      return playerLoot(
        db,
        gameRef,
        actorRef,
        {
          targetActorRef: action.target,
          ...(action.items === undefined ? {} : { itemNames: action.items }),
        },
        turnOptions(),
      );
    case "give":
      return playerGive(
        db,
        gameRef,
        actorRef,
        { targetActorRef: action.target, itemName: action.item },
        turnOptions({ inferenceService: services.inferenceService }),
      );
    case "pickup":
      return playerPickup(
        db,
        gameRef,
        actorRef,
        {
          targetAnchor: action.anchor,
          itemName: action.item,
        },
        turnOptions(),
      );
    case "use":
      return playerUse(
        db,
        gameRef,
        actorRef,
        {
          itemName: action.item,
          ...(action.target === undefined ? {} : { targetActorRef: action.target }),
          ...(action.stage === undefined ? {} : { targetStageName: action.stage }),
          ...(action.anchor === undefined ? {} : { targetAnchor: action.anchor }),
        },
        turnOptions({
          service: services.service,
          inferenceService: services.inferenceService,
        }),
      );
    case "fit":
      return playerFit(
        db,
        gameRef,
        actorRef,
        { itemName: action.item, targetAnchor: action.anchor },
        turnOptions({
          service: services.service,
          inferenceService: services.inferenceService,
        }),
      );
    case "equip":
      return playerEquip(
        db,
        gameRef,
        actorRef,
        { itemNames: asList(action.item) ?? [] },
        turnOptions({ inferenceService: services.inferenceService }),
      );
    case "unequip":
      return playerUnequip(
        db,
        gameRef,
        actorRef,
        {
          ...(action.item === undefined ? {} : { itemNames: asList(action.item) }),
          ...(action.slot === undefined ? {} : { slots: asList(action.slot) }),
        },
        turnOptions({ inferenceService: services.inferenceService }),
      );
    case "recognize-identity":
      return playerRecognizeIdentity(
        db,
        gameRef,
        actorRef,
        {
          targetActorRef: action.target,
          name: action.name,
        },
        turnOptions(),
      );
    case "ask-route":
      return playerRecallRoute(
        db,
        gameRef,
        actorRef,
        {
          ...(action.from === undefined ? {} : { fromStageRef: action.from }),
          toStageRef: action.to,
        },
        turnOptions(),
      );
  }
}

// ---------------------------------------------------------------- 回合推进

export type ActorTurnOutput = {
  ok: boolean;
  plan: ActorPlan | null;
  loopSuccess: boolean;
  /** 这次落账后是否需要补一个舞台回合。 */
  needsStage: boolean;
  state: GameStateSlice;
  messageCursor: number;
  death?: DeathSettlement[];
  deathTasks?: DeathTaskState[];
};

export type StageTurnOutput = {
  ok: boolean;
  plan: StageTurnResult["plan"] | WorldTurnResult["plan"];
  loopSuccess: boolean;
  state: GameStateSlice;
  messageCursor: number;
};

/** 回合输出不内联整份事件流：只给活状态与游标，需要事件时再拉 `messages`。 */
function actorTurnOutput(result: ActorTurnResult): ActorTurnOutput {
  return {
    ok: result.ok,
    plan: result.plan,
    loopSuccess: result.loopSuccess,
    needsStage: result.needsStage,
    state: result.state,
    messageCursor: result.messageCursor,
    ...(result.death === undefined ? {} : { death: result.death }),
    ...(result.deathTasks === undefined ? {} : { deathTasks: result.deathTasks }),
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

export type NpcAdvanceInput = {
  actors: readonly string[];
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
 * 这里的互斥只在单进程内有效——多进程部署前要换成带过期的租约（落在顺位条目上）。
 */
function claimAdvances(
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

function releaseAdvances(keys: readonly string[]): void {
  for (const key of keys) {
    ADVANCING.delete(key);
  }
}

/**
 * 宣布已经完成、死亡任务仍是 declared 时，把尸体收尾交给独立作业。
 *
 * 这一步失败只告警：死亡已经宣布，任务行还在，下一次 job 模式推进可以补推。
 * inline 模式的任务已经是 done/failed，不会入队。
 */
async function dispatchDeathTasks(
  db: Database,
  gameId: string,
  logger: TurnServices["logger"],
  dispatch: TurnServices["deathDispatch"],
): Promise<void> {
  if (dispatch !== "job") {
    return;
  }
  // 不只本次 result：上次进程在「宣布成功、作业入队之前」断掉时，
  // 任务会停在 declared 且没有 jobId；这里只补这一种，不重跑已入队的收尾。
  for (const task of await listDeathTasksAwaitingJob(db, gameId)) {
    try {
      await enqueueDeathTask(db, task.gameId, task.actorId, task.id);
    } catch (error) {
      logger?.warn(`死亡收尾入队失败: ${task.actorName}`, error);
    }
  }
}

/** 记一条 `dispatch` 轨迹：顺位期望的名次、实际推的名次、是否一致。只记录，不判罚。 */
async function recordDispatch(input: {
  trace: TraceContext | undefined;
  order: ActionOrderState;
  actorId: string;
  actorName: string;
}): Promise<void> {
  const facts = dispatchFacts(input.order, input.actorId);
  await traceEvent(input.trace, {
    event: "dispatch",
    actorId: input.actorId,
    actorName: input.actorName,
    orderId: input.order.id,
    ...facts,
  });
}

/**
 * 推权守卫：这一遍已有玩家落账的回合时，运维不能再推。
 *
 * 调用方只回答「这是不是运维」；身份判定在路由，领域只回答这一遍归谁。
 */
export async function assertOperatorMayAdvance(db: Database, gameRef: string): Promise<void> {
  const game = await getGameMeta(db, gameRef);
  const right = await readAdvanceRight(db, game.id);
  if (right.player !== null) {
    throw new GameError(
      "invalid_state",
      `这一遍已有玩家推进（${right.player} 已落账），运维只读；等这一遍收尾后开新的顺位`,
    );
  }
}

/**
 * 按给定名单逐个推进模型决策的 actor 回合。
 *
 * 不代选目标也没有「全部」开关：顺序、每人一次模型调用、撞上已死或被接管的 actor
 * 直接失败，都由调用方承担；重名去重，其余不筛。顺位只是记录，不影响这一回合能不能跑。
 */
export async function advanceNpc(
  db: Database,
  gameRef: string,
  input: NpcAdvanceInput,
  services: TurnServices,
): Promise<{ results: ActorTurnOutput[] }> {
  const options = {
    service: services.service,
    inferenceService: services.inferenceService,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
    ...(services.deathDispatch === undefined ? {} : { deathDispatch: services.deathDispatch }),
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
      const order = await readActionOrder(db, game.id);
      // 轨迹由这里开、交给回合：推进对账要挂在同一个回合上，而不是自成一条孤立记录。
      const trace = createTurnTrace({ game, turnKind: "actor" });
      const result = await runActorTurn(db, gameRef, name, {
        ...options,
        ...(trace === undefined ? {} : { trace }),
      });
      results.push(actorTurnOutput(result));
      await dispatchDeathTasks(db, game.id, services.logger, services.deathDispatch);
      const { actor } = findActorByName(result.state, name);
      if (order !== null) {
        await recordDispatch({ trace, order, actorId: actor.id, actorName: actor.name });
      }
    }
    return { results };
  } finally {
    releaseAdvances(claims);
  }
}

export type PassTurnInput = { actors: readonly string[] };

/** 空回合之后要重算外观就得有 LLM；不给只维护时长，外观留到下一次回合。 */
export type PassTurnOptions = {
  inferenceService?: ChatCompletionService;
  logger?: Logger;
};

/**
 * 空回合：这一回合过去了，但没有动作落账，账上仍然留一笔。
 *
 * 客户端用它跳过失败的一轮（否则那个人会永远卡在队首）、或记下玩家席位这一趟没动手。
 * 记的是一条事实——「轮到过他，他没动」——不是替谁编动作。
 */
export async function passTurn(
  db: Database,
  gameRef: string,
  input: PassTurnInput,
  options: PassTurnOptions = {},
): Promise<{ results: { actorName: string; counted: boolean }[] }> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const results: { actorName: string; counted: boolean }[] = [];
  for (const name of new Set(input.actors)) {
    const actor = findActorByName(state, name).actor;
    const counted = await recordPassTurn(db, state.game.id, actor.id);
    results.push({ actorName: actor.name, counted });
    // 空回合也过去了：状态效果按时长结算；死亡 actor 由 tick 自己跳过。
    // 结算与可能要跑的外观重算共用一个回合轨迹。
    const trace = createTurnTrace({ game: state.game, turnKind: "actor" });
    const status = await runStatusEffectPhase(db, state.game.id, actor.id, { trace });
    // DOT 可能在这个空回合里打死人；动作回合由 settleActorPlan 的死亡阶段接手，
    // 空回合没有那一步，这里补一次宣布，并把尸体外观/掉落交给 death 作业。
    if (status?.alive === false) {
      await settleDeathsForAction(db, state.game.id, {
        trigger: { actorId: actor.id, actorName: actor.name, killed: [] },
        dispatch: "job",
      });
      await dispatchDeathTasks(db, state.game.id, undefined, "job");
      continue;
    }
    // 效果可能在这个空回合里到期：看得见的东西少了，就要重算并广播。
    if (status !== undefined && options.inferenceService !== undefined) {
      await refreshAppearanceForEffects(db, state.game.id, actor.name, status, {
        service: options.inferenceService,
        ...(options.logger === undefined ? {} : { logger: options.logger }),
        trace,
      });
    }
  }
  return { results };
}

export type StageAdvanceInput = { stages: readonly string[] };

/**
 * 按给定名单逐个推进舞台回合。
 *
 * 与 `advanceNpc` 同一套取舍：舞台由名单决定，引擎不代选，也没有「全部」开关；
 * 重复名字去重，名单里每个舞台都真的跑一个回合。一次调用仍然只推这一层，不级联到 world。
 */
export async function advanceStage(
  db: Database,
  gameRef: string,
  input: StageAdvanceInput,
  services: LlmServices,
): Promise<{ results: StageTurnOutput[] }> {
  const options = {
    service: services.service,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
  };
  const results: StageTurnOutput[] = [];
  for (const stage of new Set(input.stages)) {
    results.push(stageTurnOutput(await runStageTurn(db, gameRef, stage, options)));
  }
  return { results };
}

export async function advanceWorld(
  db: Database,
  gameRef: string,
  services: LlmServices,
): Promise<StageTurnOutput> {
  const result = await runWorldTurn(db, gameRef, {
    service: services.service,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.onStep === undefined ? {} : { onStep: services.onStep }),
  });
  return worldTurnOutput(result);
}

export type WorldRoundOutput = {
  ok: boolean;
  /** 本轮已经收过：没有重复写账，也没有再推进时钟。 */
  skipped: boolean;
  state: GameStateSlice;
  messageCursor: number;
};

/**
 * world 占位回合：一条顺位的最后一格，只记一笔与收尾，不跑模型。
 *
 * 真实 world 仲裁仍由 `advanceWorld` 在开发期入口运行；这里只做一次“空计划”落账——
 * 推进时钟、记一条 world 账、把顺位标记为完成，不写 memory、不写公共事件、不结束游戏。
 *
 * 守卫放在落账前：活人没走完不推；这一遍已经收过则幂等跳过（`skipped`）。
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
  // 读最近一条（含已收尾的）：没有顺位是错，已经收过是幂等跳过。
  const order = await readLatestActionOrder(db, state.game.id);
  if (order === null) {
    throw new GameError("invalid_state", "没有进行中的行动顺位，不能推 world 回合");
  }
  if (order.status === "completed") {
    return { ok: true, skipped: true, ...(await readTurnDelivery(db, state.game.id)) };
  }
  if (!order.worldPending) {
    throw new GameError("invalid_state", "活人还没走完，不能推 world 回合");
  }

  const trace = createTurnTrace({ game: state.game, turnKind: "world" });
  await traceEvent(trace, {
    event: "turn_start",
    label: state.world.name,
    contentVersion: state.game.contentVersion,
    clock: state.game.clock,
    at: state.game.clock + 1,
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

export type AppearanceInput = { actors: readonly string[] };

export type AppearanceResult = AppearanceOutcome & { actor: string };

/**
 * 按给定名单逐个重推外观：名字决定走哪条路径——活人重算，尸体刷新尸体外观。
 *
 * 两条路都不写外观变化事件：维护性重推不广播，见 `docs/appearance.md`。
 *
 * 名单由调用方给，引擎不代选，也没有隐式的「跳过尸体」：点名一具尸体就真的会重推它。
 * 这里也不顺手做死亡收尾——hp 归零后的掉活与宣布属于 `deaths`，两个入口刻意分开，
 * 谁都不替对方多做一步。
 */
export async function advanceAppearance(
  db: Database,
  gameRef: string,
  input: AppearanceInput,
  services: LlmServices,
): Promise<{ results: AppearanceResult[] }> {
  // 一次快照判生死：外观任务不改 hp，名单里每一条看的是同一份状态。
  const state = await getGameState(db, gameRef);
  const options = { service: services.service };
  const results: AppearanceResult[] = [];
  for (const actorRef of new Set(input.actors)) {
    const target = findActorByName(state, actorRef).actor;
    const result = isAlive(target)
      ? await rebuildAppearance(db, gameRef, actorRef, options)
      : await refreshCorpseAppearance(db, gameRef, actorRef, options);
    results.push({ actor: actorRef, ...result });
  }
  return { results };
}

/** 对每个 hp 归零且未收尾的 actor 跑一次死亡阶段。 */
export async function settleDeaths(
  db: Database,
  gameRef: string,
  services: LlmServices,
): Promise<{ deaths: DeathSettlement[] }> {
  const state = await getGameState(db, gameRef);
  const deaths: DeathSettlement[] = [];
  for (const actor of await scanDeathsToSettle(db, state.game.id)) {
    const task = await ensureDeathTask(db, {
      gameId: state.game.id,
      actorId: actor.id,
      actorName: actor.name,
      stageId: actor.stageId,
    });
    const settlement = await settleDeath(db, state.game.id, actor, {
      service: services.service,
      ...(services.logger === undefined ? {} : { logger: services.logger }),
    });
    if (settlement.declared) {
      await markDeathTaskDeclared(db, task.id);
      await markDeathTaskFinished(db, task.id, { error: deathTaskError(settlement) });
    }
    deaths.push(settlement);
  }
  return { deaths };
}
