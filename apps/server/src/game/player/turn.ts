/** 玩家入口的回合：一批动作、一批认知，一次落账。不跑模型。 */

import type { Database } from "../../db/pool";
import { createTurnTrace, traceEvent } from "../../debug/trace";
import { WEAR_ACTION_KINDS } from "../actions";
import { parseCall } from "../actions/call";
import { parseEquip } from "../actions/equip";
import { parseTeleport } from "../actions/teleport";
import { parseUnequip } from "../actions/unequip";
import { findActorByName, findActorByRef, stageOfActor } from "../actor-state";
import {
  type DialogueAuditResult,
  dialogueContextFor,
  isDialogueAction,
} from "../agents/dialogue-audit";
import { DialogueBlockedError, GameError } from "../errors";
import { getGameStateSlice, readTurnDelivery } from "../game-state";
import { addressLookupFor, handleOf, parseSignatureName } from "../kernel/addressing";
import type {
  ActorAction,
  ActorPlan,
  ActorState,
  ActorTurnResult,
  GameStateSlice,
  RouteFailure,
  RouteQuery,
  StageState,
} from "../kernel/types";
import { MEMORY_KINDS } from "../memory/kinds";
import { isPlayerControlled } from "../persistence/actor-controls";
import { resolveRouteQuestion } from "../route";
import { settleActorPlan } from "../settle-plan";
import { auditPlannedDialogues } from "./audit";
import type { PlayerActionOptions } from "./inputs";
import {
  asList,
  type PlayerActionRequest,
  type PlayerTurnRequest,
  WEAR_WITH_COGNITION,
} from "./request";

/** 请求里那一条动作 → 引擎动作。参数解析复用模型工具那一份。 */
function actionOf(request: PlayerActionRequest): ActorAction {
  switch (request.kind) {
    case "say":
      return {
        kind: "say",
        targetActorHandle: request.target,
        message: request.message,
      };
    case "whisper":
      return {
        kind: "whisper",
        targetActorHandle: request.target,
        message: request.message,
      };
    case "call":
      return parseCall({ targetActorName: request.target, message: request.message });
    case "announce":
      return { kind: "announce", message: request.message };
    case "move":
      return {
        kind: "move",
        targetStageName: request.to,
        fromAnchor: request.fromAnchor,
      };
    case "teleport":
      return parseTeleport({ targetStageName: request.to });
    case "wait":
      return { kind: "wait" };
    case "hide":
      return { kind: "hide" };
    case "reveal":
      return { kind: "reveal" };
    case "strike":
      return { kind: "strike", targetActorHandle: request.target };
    case "brawl":
      return { kind: "brawl", targetActorHandle: request.target };
    case "steal":
      return {
        kind: "steal",
        targetActorHandle: request.target,
        itemName: request.item,
      };
    case "give":
      return {
        kind: "give",
        targetActorHandle: request.target,
        itemName: request.item,
      };
    case "inspect":
      return { kind: "inspect", targetActorHandle: request.target };
    case "loot":
      return {
        kind: "loot",
        targetActorHandle: request.target,
        ...(request.items === undefined ? {} : { itemNames: request.items }),
      };
    case "pickup":
      return {
        kind: "pickup",
        targetAnchor: request.anchor,
        itemName: request.item,
      };
    case "use":
      return {
        kind: "use",
        itemName: request.item,
        ...(request.target === undefined ? {} : { targetActorHandle: request.target }),
        ...(request.stage === undefined ? {} : { targetStageName: request.stage }),
        ...(request.anchor === undefined ? {} : { targetAnchor: request.anchor }),
      };
    case "fit":
      return {
        kind: "fit",
        itemName: request.item,
        targetAnchor: request.anchor,
      };
    case "equip":
      // 批量规则只有一份：这里复用模型工具的解析器，参数错时的文案两边一致。
      return parseEquip({ itemNames: asList(request.item) ?? [] });
    case "unequip":
      return parseUnequip({ itemNames: asList(request.item), slots: asList(request.slot) });
  }
}

/** 认知按这条动作开始前的状态解析：与模型那边的计划同口径。 */
function planOf(state: GameStateSlice, actor: ActorState, request: PlayerTurnRequest): ActorPlan {
  const current = stageOfActor(state, actor.id);
  const identities = (request.identities ?? []).map((item) => {
    const target = findActorByRef(state, item.target);
    return { handle: handleOf(target.signature.seq), name: parseSignatureName(item.name) };
  });
  const routes: RouteQuery[] = [];
  const routeFailures: RouteFailure[] = [];
  for (const question of request.routes ?? []) {
    const resolution = resolveRouteQuestion(state, current, {
      ...(question.from === undefined ? {} : { fromStageRef: question.from }),
      toStageRef: question.to,
    });
    // 地名对不上也是一次回忆的结论：落成「无法寻路」的认知，而不是把整个回合判成失败。
    if (resolution.ok) {
      routes.push(resolution.query);
    } else {
      routeFailures.push(resolution.failure);
    }
  }
  return {
    actions: (request.actions ?? []).map((action) => actionOf(action)),
    ...(identities.length === 0 ? {} : { identities }),
    ...(routes.length === 0 ? {} : { routes }),
    ...(routeFailures.length === 0 ? {} : { routeFailures }),
  };
}

/**
 * 玩家入口是 god view，可以用真名 / 引用指定目标；但进入结算前必须
 * 换成该 actor 当前地址表发出的 actor-facing 引用，后续只走签名 / 当前名字入口。
 */
function normalizePlayerTargets(
  state: GameStateSlice,
  actor: ActorState,
  stage: StageState,
  plan: ActorPlan,
): ActorPlan {
  const address = addressLookupFor(state, actor, stage);
  return {
    ...plan,
    actions: plan.actions.map((action) => {
      if (!("targetActorHandle" in action) || !action.targetActorHandle) {
        return action;
      }
      const target = findActorByRef(state, action.targetActorHandle);
      const token = address(target.id).token;
      if (token.length === 0) {
        throw new GameError("invalid_action", `当前舞台内找不到引用: ${action.targetActorHandle}`);
      }
      return { ...action, targetActorHandle: token };
    }),
  };
}

/** 没有动作的回合用认知类别做轨迹标签；顺序与落账顺序一致。 */
function extraLabel(plan: ActorPlan): string {
  if ((plan.identities?.length ?? 0) > 0) {
    return MEMORY_KINDS.identityUpdate;
  }
  if ((plan.routes?.length ?? 0) > 0) {
    return MEMORY_KINDS.routeRecall;
  }
  if ((plan.routeFailures?.length ?? 0) > 0) {
    return MEMORY_KINDS.routeFailed;
  }
  return "empty_plan";
}

export async function submitPlayerTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  request: PlayerTurnRequest,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  let plan = planOf(state, actor, request);
  // 换装编辑不写记忆；认知跟上去会只剩地址表变了、记忆没变。
  const wear =
    plan.actions.length > 0 &&
    plan.actions.every((action) => (WEAR_ACTION_KINDS as readonly string[]).includes(action.kind));
  if (wear && (plan.identities !== undefined || plan.routes !== undefined)) {
    throw new GameError("invalid_action", WEAR_WITH_COGNITION);
  }

  if (!(await isPlayerControlled(db, state.game.id, actor.id))) {
    throw new GameError("invalid_action", `actor 没有玩家端绑定: ${actor.name}`);
  }
  // 攒下的换装编辑还没交出去：这个回合只能更新外观（`wait`），或者接着改穿戴。
  const wearOrSubmit = plan.actions.every(
    (action) =>
      action.kind === "wait" || (WEAR_ACTION_KINDS as readonly string[]).includes(action.kind),
  );
  if (actor.appearanceStale && !wearOrSubmit) {
    throw new GameError("invalid_action", "这一身换装还没交出去：先用更新外观结束这个回合");
  }

  const { stage } = stageOfActor(state, actor.id);
  // 台词审核要看目标是谁，必须用**玩家原本写的真名 / 编号**解析：
  // 地址一归一成观察者称呼，就不再是真名了。
  const dialogues = plan.actions.filter(isDialogueAction);
  const auditContext =
    dialogues.length === 0
      ? undefined
      : dialogueContextFor({
          state,
          actor,
          stageName: stage?.name ?? "",
          lines: dialogues.map((dialogue) => ({
            action: dialogue,
            targetActorId:
              dialogue.kind === "announce"
                ? null
                : dialogue.kind === "call"
                  ? findActorByName(state, dialogue.targetActorName).actor.id
                  : findActorByRef(state, dialogue.targetActorHandle).id,
          })),
        });
  plan = normalizePlayerTargets(state, actor, stage, plan);
  // 轨迹由调用方开就沿用那一条：推进对账要挂在同一个回合上，不能自成一条孤立记录。
  const trace = options.trace ?? createTurnTrace({ game: state.game, turnKind: "player" });
  await traceEvent(trace, {
    event: "turn_start",
    label: plan.actions[0]?.kind ?? extraLabel(plan),
    actorId: actor.id,
    actorName: actor.name,
    stageId: stage.id,
    stageName: stage.name,
    contentVersion: state.game.contentVersion,
  });
  // 审核是整批一个结论：任一句不合规就整批作废。作废之后还有非对话动作就照常落账，
  // 只剩台词时整个回合不执行——与「一句台词被拒」的旧语义一致。
  let blocked: DialogueAuditResult | undefined;
  if (auditContext !== undefined) {
    const audit = await auditPlannedDialogues({
      db,
      trace,
      context: auditContext,
      ...(options.judge ? { judge: options.judge } : {}),
    });
    if (!audit.allowed) {
      if (dialogues.length === plan.actions.length) {
        await traceEvent(trace, { event: "turn_end", ok: false });
        throw new DialogueBlockedError({
          httpStatus: audit.failureKind ? 503 : 422,
          reason: audit.reason,
          categories: audit.categories,
          ...(audit.failureKind ? { failureKind: audit.failureKind } : {}),
          auditId: audit.auditId ?? "",
        });
      }
      blocked = audit;
      plan = { ...plan, actions: plan.actions.filter((action) => !isDialogueAction(action)) };
    }
  }

  // 只挑结算认得的字段：`judge` 是玩家入口的台词审核，结算不读它。
  const result = await settleActorPlan(db, state.game.id, actor.id, plan, true, {
    // 换装编辑（`countsAsTurn: false`）要一路传到结算：它决定推不推时钟、写不写记忆。
    countsAsTurn: !wear,
    ...(options.service ? { service: options.service } : {}),
    ...(options.inferenceService ? { inferenceService: options.inferenceService } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.auditNameLeaks === undefined ? {} : { auditNameLeaks: options.auditNameLeaks }),
    ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
    ...(options.deathDispatch === undefined ? {} : { deathDispatch: options.deathDispatch }),
    ...(options.drop === undefined ? {} : { drop: options.drop }),
    ...(trace ? { trace } : {}),
  });
  await traceEvent(trace, { event: "turn_end", ok: result.ok });
  if (!result.ok) {
    throw new GameError("invalid_action", result.rejection ?? "玩家行动被拒绝");
  }

  return {
    ...(await readTurnDelivery(db, state.game.id)),
    ok: true,
    plan,
    needsStage: result.needsStage ?? false,
    ...(result.stage == null ? {} : { stage: result.stage }),
    countedTurn: !wear,
    ...(blocked === undefined
      ? {}
      : {
          dialogueBlocked: {
            reason: blocked.reason,
            categories: blocked.categories,
            ...(blocked.failureKind ? { failureKind: blocked.failureKind } : {}),
            ...(blocked.auditId ? { auditId: blocked.auditId } : {}),
          },
        }),
    ...(result.death ? { death: result.death } : {}),
    ...(result.deathTasks ? { deathTasks: result.deathTasks } : {}),
    ...(result.appearanceError === undefined ? {} : { appearanceError: result.appearanceError }),
    ...(result.deathError === undefined ? {} : { deathError: result.deathError }),
  };
}
