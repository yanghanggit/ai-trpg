/** 玩家入口的回合：一批动作定型成计划后一次落账。不跑模型。 */

import { randomUUID } from "node:crypto";
import type { Database } from "../../db/pool";
import type { TraceContext } from "../../debug/trace";
import { createTurnTrace, traceEvent } from "../../debug/trace";
import { parseCall } from "../actions/call";
import { parseEquip } from "../actions/equip";
import { parseLoot } from "../actions/loot";
import { parseActionTags } from "../actions/tags";
import { parseTeleport } from "../actions/teleport";
import { parseUnequip } from "../actions/unequip";
import { assertWearAllowed } from "../actions/wear";
import { applyActorPlan, validateActorPlan } from "../actor-plan";
import { canonicalizeActorPlan } from "../actor-plan/normalize";
import type { ApplyActorPlanOptions } from "../actor-plan/types";
import {
  findActorByName,
  findActorByRef,
  findActorBySignatureSeq,
  stageOfActor,
} from "../actor-state/locate";
import { dialogueContextFor, isDialogueAction } from "../agents/dialogue-audit/context";
import type { DialogueAuditResult, DialogueJudge } from "../agents/dialogue-audit/types";
import { DialogueBlockedError, GameError } from "../errors";
import { getGameStateSlice, readTurnDelivery } from "../game-state";
import type { ActorAction, EquipAction, UnequipAction } from "../kernel/actor-action";
import type { ActorState, StageState } from "../kernel/actor-state";
import {
  type ItemSeq,
  itemSeqOf,
  parseItemSeq,
  parseSignatureSeq,
  parseStageSeq,
  type SignatureSeq,
  signatureSeqOf,
  stageSeqOf,
} from "../kernel/addressing/refs";
import type { ActorTurnResult, GameStateSlice } from "../kernel/game-state";
import type { ActorPlan } from "../kernel/plan/actor";
import { isPlayerControlled } from "../persistence/actor-controls";
import { insertTurnPlan, removeTurnPlan, type TurnPlanMeta } from "../persistence/plans";
import { findStage } from "../stage-state/locate";
import { auditPlannedDialogues } from "./audit";
import {
  asList,
  type PlayerActionRequest,
  type PlayerTurnRequest,
  type PlayerWearActionRequest,
} from "./request";

/** 玩家入口可用锚点名字或 key；统一归一成稳定 key（名字优先，保持旧入口语义）。 */
function anchorKeyOf(stage: Pick<StageState, "anchors">, ref: string): string {
  const value = ref.trim();
  const anchor =
    stage.anchors.find((candidate) => candidate.name === value) ??
    stage.anchors.find((candidate) => candidate.key === value);
  return anchor?.key ?? value;
}

/** 玩家入口可用通路名字或 key；统一归一成稳定 key（名字优先）。 */
function gateKeyOf(stage: Pick<StageState, "gates">, ref: string): string {
  const value = ref.trim();
  const gate =
    stage.gates.find((candidate) => candidate.name === value) ??
    stage.gates.find((candidate) => candidate.key === value);
  return gate?.key ?? value;
}

function itemSeqIn(
  items: readonly { seq: number }[],
  seq: number,
  missing: (value: number) => string,
): ItemSeq {
  const item = items.find((candidate) => candidate.seq === seq);
  if (!item) {
    throw new GameError("invalid_action", missing(seq));
  }
  return itemSeqOf(item.seq);
}

/** 与 `resolveVisibleActor` 同口径：目标必须在本舞台且非隐匿（自己除外）。 */
function visibleTargetActor(stage: StageState, actor: ActorState, seq: SignatureSeq): ActorState {
  const target = stage.actors.find((candidate) => candidate.signature.seq === seq);
  if (!target || (target.concealed && target.id !== actor.id)) {
    throw new GameError("invalid_action", `当前舞台内找不到这个目标序号: ${seq}`);
  }
  return target;
}

function actorSeqOf(
  state: GameStateSlice,
  target: string | undefined,
  targetSignatureSeq: number | undefined,
  label: string,
) {
  if (targetSignatureSeq !== undefined) {
    return parseSignatureSeq(targetSignatureSeq, `${label} 的 targetSignatureSeq`);
  }
  if (target === undefined) {
    throw new GameError("invalid_action", `${label} 缺少目标`);
  }
  return signatureSeqOf(findActorByRef(state, target).signature.seq);
}

/** 请求里那一条动作 → 引擎动作。名字/id 在入口归一成结构化序号。 */
function actionOf(
  state: GameStateSlice,
  actor: ActorState,
  request: PlayerActionRequest,
  stage: StageState,
): ActorAction {
  switch (request.kind) {
    case "say": {
      const tags = parseActionTags(request.tags, request.kind);
      return {
        kind: "say",
        targetSignatureSeq: actorSeqOf(
          state,
          request.target,
          request.targetSignatureSeq,
          request.kind,
        ),
        message: request.message,
        ...(tags === undefined ? {} : { tags }),
      };
    }
    case "whisper": {
      const tags = parseActionTags(request.tags, request.kind);
      return {
        kind: "whisper",
        targetSignatureSeq: actorSeqOf(
          state,
          request.target,
          request.targetSignatureSeq,
          request.kind,
        ),
        message: request.message,
        ...(tags === undefined ? {} : { tags }),
      };
    }
    case "call":
      return parseCall({
        targetActorName: request.target,
        message: request.message,
        ...(request.tags === undefined ? {} : { tags: request.tags }),
      });
    case "announce": {
      const tags = parseActionTags(request.tags, request.kind);
      return {
        kind: "announce",
        message: request.message,
        ...(tags === undefined ? {} : { tags }),
      };
    }
    case "move": {
      const fromGate =
        request.fromGate === undefined ? {} : { fromGateKey: gateKeyOf(stage, request.fromGate) };
      if (request.targetStageSeq !== undefined) {
        return {
          kind: "move",
          targetStageSeq: parseStageSeq(request.targetStageSeq, "move 的 targetStageSeq"),
          ...fromGate,
        };
      }
      const raw = request.to ?? "";
      try {
        return {
          kind: "move",
          targetStageSeq: stageSeqOf(findStage(state, raw).seq),
          ...fromGate,
        };
      } catch {
        return { kind: "move", targetStageName: raw, ...fromGate };
      }
    }
    case "teleport":
      return parseTeleport({ targetStageName: request.to });
    case "wait":
      return { kind: "wait" };
    case "hide":
      return { kind: "hide" };
    case "reveal":
      return { kind: "reveal" };
    case "strike":
      return {
        kind: "strike",
        targetSignatureSeq: actorSeqOf(
          state,
          request.target,
          request.targetSignatureSeq,
          request.kind,
        ),
      };
    case "brawl":
      return {
        kind: "brawl",
        targetSignatureSeq: actorSeqOf(
          state,
          request.target,
          request.targetSignatureSeq,
          request.kind,
        ),
      };
    case "steal": {
      const targetSignatureSeq = actorSeqOf(
        state,
        request.target,
        request.targetSignatureSeq,
        request.kind,
      );
      const target = visibleTargetActor(stage, actor, targetSignatureSeq);
      return {
        kind: "steal",
        targetSignatureSeq,
        itemSeq: itemSeqIn(target.items, request.item, (value) => `actor 没有这件道具: ${value}`),
      };
    }
    case "give":
      return {
        kind: "give",
        targetSignatureSeq: actorSeqOf(
          state,
          request.target,
          request.targetSignatureSeq,
          request.kind,
        ),
        itemSeq: itemSeqIn(actor.items, request.item, (value) => `actor 没有这件道具: ${value}`),
      };
    case "inspect":
      return {
        kind: "inspect",
        targetSignatureSeq: actorSeqOf(
          state,
          request.target,
          request.targetSignatureSeq,
          request.kind,
        ),
      };
    case "loot": {
      const targetSignatureSeq = actorSeqOf(
        state,
        request.target,
        request.targetSignatureSeq,
        request.kind,
      );
      if (request.items === undefined) {
        return { kind: "loot", targetSignatureSeq };
      }
      const target = visibleTargetActor(stage, actor, targetSignatureSeq);
      if (target.hp > 0) {
        throw new GameError("invalid_action", `${target.name}还活着，搜刮只对尸体；活人用 steal`);
      }
      const missing = request.items.filter(
        (seq) => !target.dropBagItems.some((candidate) => candidate.seq === seq),
      );
      if (missing.length > 0) {
        throw new GameError(
          "invalid_action",
          `${target.name}的掉落背包里没有这些道具: ${missing.join("、")}`,
        );
      }
      const itemSeqs = request.items.map((seq) => itemSeqOf(seq));
      return parseLoot({
        targetSignatureSeq,
        ...(itemSeqs.length === 0 ? {} : { itemSeqs }),
      });
    }
    case "pickup": {
      const targetAnchorKey = anchorKeyOf(stage, request.anchor);
      const anchor = stage.anchors.find((candidate) => candidate.key === targetAnchorKey);
      if (!anchor) {
        throw new GameError("invalid_action", `当前舞台没有这个可交互锚点: ${targetAnchorKey}`);
      }
      return {
        kind: "pickup",
        targetAnchorKey,
        itemSeq: itemSeqIn(
          anchor.items,
          request.item,
          (value) => `「${anchor.name}」上没有「${value}」。`,
        ),
      };
    }
    case "use":
      return {
        kind: "use",
        itemSeq: itemSeqIn(actor.items, request.item, (value) => `actor 没有这件道具: ${value}`),
        ...(request.target === undefined && request.targetSignatureSeq === undefined
          ? {}
          : {
              targetSignatureSeq: actorSeqOf(
                state,
                request.target,
                request.targetSignatureSeq,
                request.kind,
              ),
            }),
        ...(request.stage === undefined
          ? {}
          : { targetStageSeq: stageSeqOf(findStage(state, request.stage).seq) }),
        ...(request.anchor === undefined
          ? {}
          : { targetAnchorKey: anchorKeyOf(stage, request.anchor) }),
        ...(request.targetItem === undefined
          ? {}
          : { targetItemSeq: parseItemSeq(request.targetItem, "use 的 targetItem") }),
      };
    case "fit":
      return {
        kind: "fit",
        itemSeq: itemSeqIn(actor.items, request.item, (value) => `actor 没有这件道具: ${value}`),
        ...(request.anchor === undefined
          ? {}
          : { targetAnchorKey: anchorKeyOf(stage, request.anchor) }),
        ...(request.targetItem === undefined
          ? {}
          : { targetItemSeq: parseItemSeq(request.targetItem, "fit 的 targetItem") }),
      };
    case "equip":
    case "unequip":
      assertWearAllowed(request.kind, actor.actions, actor.name);
      return wearActionOf(request, actor);
  }
}

/** 草稿命令 → 引擎动作；与玩家回合共用解析器与文案。 */
export function wearActionOf(
  request: PlayerWearActionRequest,
  actor: Pick<ActorState, "items">,
): EquipAction | UnequipAction {
  const itemSeqs = asList(request.item)?.map((ref) =>
    itemSeqIn(actor.items, ref, (value) => `actor 没有这件道具: ${value}`),
  );
  if (request.kind === "equip") {
    // 批量规则只有一份：这里复用模型工具的解析器，参数错时的文案两边一致。
    return parseEquip({ itemSeqs: itemSeqs ?? [] });
  }
  return parseUnequip({
    ...(itemSeqs === undefined ? {} : { itemSeqs }),
    slots: asList(request.slot),
  });
}

function planOf(
  state: GameStateSlice,
  actor: ActorState,
  request: PlayerTurnRequest,
  stage: StageState,
): ActorPlan {
  return {
    actions: (request.actions ?? []).map((action) => actionOf(state, actor, action, stage)),
  };
}

/** 玩家计划选项：落账选项加上台词审核器。 */
export type PlayerActionOptions = ApplyActorPlanOptions & { judge?: DialogueJudge };

export type PlayerActorPlanBuild = {
  gameId: string;
  subject: { id: string; name: string };
  plan: ActorPlan;
  meta: TurnPlanMeta;
  trace: TraceContext | undefined;
};

/**
 * 玩家回合的规划段：数据解析、审核、整理与当期校验；不落账、不推时刻。
 *
 * 解析不过、整批台词被审核挡或校验不过都照旧写拒绝记忆并抛出；成功时计划已定型。
 */
export async function buildPlayerActorPlan(
  db: Database,
  gameRef: string,
  actorRef: string,
  request: PlayerTurnRequest,
  options: PlayerActionOptions = {},
): Promise<PlayerActorPlanBuild> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  const { stage } = stageOfActor(state, actor.id);
  let plan: ActorPlan;
  try {
    plan = planOf(state, actor, request, stage);
  } catch (error) {
    if (!(error instanceof GameError)) {
      throw error;
    }
    const trace =
      options.trace ??
      createTurnTrace({ game: state.game, user: state.game.ownerUsername, turnKind: "player" });
    const result = await applyActorPlan(db, state.game.id, actor.id, null, true, {
      ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
      ...(options.knowledgeRecalls === undefined
        ? {}
        : { knowledgeRecalls: options.knowledgeRecalls }),
      trace,
      rejection: error.message,
    });
    await traceEvent(trace, { event: "turn_end", ok: false });
    throw new GameError("invalid_action", result.rejection ?? error.message);
  }

  if (!(await isPlayerControlled(db, state.game.id, actor.id))) {
    throw new GameError("invalid_action", `actor 没有玩家端绑定: ${actor.name}`);
  }
  // 台词审核要看目标是谁：玩家提交的结构化序号直接解析到 actor。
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
                  : findActorBySignatureSeq(state, dialogue.targetSignatureSeq).actor.id,
          })),
        });
  // 轨迹由调用方开就沿用那一条：推进对账要挂在同一个回合上，不能自成一条孤立记录。
  const trace =
    options.trace ??
    createTurnTrace({ game: state.game, user: state.game.ownerUsername, turnKind: "player" });
  await traceEvent(trace, {
    event: "turn_start",
    label: plan.actions[0]?.kind ?? "empty_plan",
    actorId: actor.id,
    actorName: actor.name,
    stageId: stage.id,
    stageName: stage.name,
    contentVersion: state.game.contentVersion,
  });
  // 审核是整批一个结论：任一句不合规就整批作废。作废之后还有动作段的动作就照常落账，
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

  const canonical = canonicalizeActorPlan(plan, { loopSuccess: true });
  const settled = canonical.plan ?? { actions: [{ kind: "wait" }] };
  await traceEvent(trace, { event: "plan", actions: settled.actions });
  const validated = await validateActorPlan(db, state.game.id, actor.id, settled, {
    trace,
    ...(options.knowledgeRecalls === undefined
      ? {}
      : { knowledgeRecalls: options.knowledgeRecalls }),
  });
  if (!validated.ok) {
    await traceEvent(trace, { event: "turn_end", ok: false });
    throw new GameError("invalid_action", validated.rejection ?? "玩家行动被拒绝");
  }
  return {
    gameId: state.game.id,
    subject: { id: actor.id, name: actor.name },
    plan: settled,
    trace,
    meta: {
      control: "player",
      ...(trace ? { traceTurnId: trace.turnId } : {}),
      ...(canonical.waitFallbackNote === undefined
        ? {}
        : { waitFallbackNote: canonical.waitFallbackNote }),
      ...(canonical.orderNote === undefined ? {} : { orderNote: canonical.orderNote }),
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
      ...(options.knowledgeRecalls === undefined
        ? {}
        : { knowledgeRecalls: options.knowledgeRecalls.map((item) => ({ ...item })) }),
    },
  };
}

export async function submitPlayerTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  request: PlayerTurnRequest,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const built = await buildPlayerActorPlan(db, gameRef, actorRef, request, options);
  const planId = randomUUID();
  await insertTurnPlan(db, {
    id: planId,
    gameId: built.gameId,
    kind: "actor",
    subjectId: built.subject.id,
    subjectName: built.subject.name,
    status: "ready",
    plan: built.plan,
    meta: built.meta,
  });
  try {
    const result = await applyActorPlan(db, built.gameId, built.subject.id, built.plan, true, {
      ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
      trace: built.trace,
      tracePlan: false,
      consumePlanId: planId,
      ...(built.meta.waitFallbackNote === undefined
        ? {}
        : { waitFallbackNote: built.meta.waitFallbackNote }),
      ...(built.meta.orderNote === undefined ? {} : { orderNote: built.meta.orderNote }),
      ...(built.meta.knowledgeRecalls === undefined
        ? {}
        : { knowledgeRecalls: built.meta.knowledgeRecalls }),
    });
    await traceEvent(built.trace, { event: "turn_end", ok: result.ok });
    if (!result.ok) {
      throw new GameError("invalid_action", result.rejection ?? "玩家行动被拒绝");
    }
    return {
      ...(await readTurnDelivery(db, built.gameId)),
      ok: true,
      plan: result.plan,
      needsStage: result.needsStage ?? false,
      ...(result.stage == null ? {} : { stage: result.stage }),
      ...(built.meta.dialogueBlocked === undefined
        ? {}
        : { dialogueBlocked: built.meta.dialogueBlocked }),
      ...(result.killed === undefined ? {} : { killed: result.killed }),
      ...(result.appearanceDue === undefined ? {} : { appearanceDue: result.appearanceDue }),
      ...(result.affixFollowUps === undefined ? {} : { affixFollowUps: result.affixFollowUps }),
    };
  } catch (error) {
    await removeTurnPlan(db, built.gameId, planId);
    throw error;
  }
}
