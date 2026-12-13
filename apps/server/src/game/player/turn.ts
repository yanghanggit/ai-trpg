import type { Database } from "../../db/pool";
import { createTurnTrace, traceEvent } from "../../debug/trace";
import { WEAR_ACTION_KINDS } from "../actions";
import { findActorByName, findActorByRef, stageOfActor } from "../actor-state";
import {
  type DialogueAuditResult,
  dialogueContextFor,
  isDialogueAction,
} from "../agents/dialogue-audit";
import { DialogueBlockedError, GameError } from "../errors";
import { readTurnDelivery } from "../game-state";
import { addressLookupFor } from "../kernel/addressing";
import type {
  ActorPlan,
  ActorState,
  ActorTurnResult,
  GameStateSlice,
  StageState,
} from "../kernel/types";
import { MEMORY_KINDS } from "../memory/kinds";
import { isPlayerControlled } from "../persistence/actor-controls";
import { settleActorPlan } from "../settle-plan";
import { auditPlannedDialogues } from "./audit";
import type { PlayerActionOptions } from "./inputs";

/**
 * 玩家入口的回合：一批动作，加一批认知。
 *
 * 形状直接是 `ActorPlan`——落账与记忆只有一份，玩家入口只是跳过计划与工具，
 * 把已经决定好的那几条喂给同一个结算层（见 `docs/actor-actions-memory.md`）。
 */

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

/** 一个已决定的回合走同一份结算路径：审核、归一、落账各一次。 */
export async function settlePlayerPlan(
  db: Database,
  state: GameStateSlice,
  actor: ActorState,
  plan: ActorPlan,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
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
        await traceEvent(trace, { event: "turn_end", ok: false, loopSuccess: true });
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
    countsAsTurn: options.countsAsTurn ?? true,
    ...(options.service ? { service: options.service } : {}),
    ...(options.inferenceService ? { inferenceService: options.inferenceService } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.auditNameLeaks === undefined ? {} : { auditNameLeaks: options.auditNameLeaks }),
    ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
    ...(options.deathDispatch === undefined ? {} : { deathDispatch: options.deathDispatch }),
    ...(trace ? { trace } : {}),
  });
  await traceEvent(trace, { event: "turn_end", ok: result.ok, loopSuccess: true });
  if (!result.ok) {
    throw new GameError("invalid_action", result.rejection ?? "玩家行动被拒绝");
  }

  return {
    ...(await readTurnDelivery(db, state.game.id)),
    ok: true,
    plan,
    loopSuccess: true,
    needsStage: result.needsStage ?? false,
    ...(result.stage == null ? {} : { stage: result.stage }),
    countedTurn: options.countsAsTurn ?? true,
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
