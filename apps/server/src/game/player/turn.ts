/** 玩家入口的回合：一批动作，一次落账。不跑模型。 */

import type { Database } from "../../db/pool";
import { createTurnTrace, traceEvent } from "../../debug/trace";
import { parseCall } from "../actions/call";
import { parseEquip } from "../actions/equip";
import { parseLoot } from "../actions/loot";
import { parseActionTags } from "../actions/tags";
import { parseTeleport } from "../actions/teleport";
import { parseUnequip } from "../actions/unequip";
import { assertWearAllowed } from "../actions/wear";
import {
  findActorByName,
  findActorByRef,
  findActorBySignatureSeq,
  stageOfActor,
} from "../actor-state";
import {
  type DialogueAuditResult,
  type DialogueJudge,
  dialogueContextFor,
  isDialogueAction,
} from "../agents/dialogue-audit";
import { DialogueBlockedError, GameError } from "../errors";
import { getGameStateSlice, readTurnDelivery } from "../game-state";
import {
  type ItemSeq,
  itemSeqOf,
  parseSignatureSeq,
  parseStageSeq,
  type SignatureSeq,
  signatureSeqOf,
  stageSeqOf,
} from "../kernel/addressing";
import type {
  ActorAction,
  ActorPlan,
  ActorState,
  ActorTurnResult,
  EquipAction,
  GameStateSlice,
  StageState,
  UnequipAction,
} from "../kernel/types";
import { isPlayerControlled } from "../persistence/actor-controls";
import { normalizeActorPlan, type SettleActorPlanOptions, settleActorPlan } from "../settle-plan";
import { findStage } from "../stage-state";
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

/** 玩家入口按名字（优先）或序号字符串定位作用域内的一件道具。 */
function itemIn(items: readonly { seq: number; name: string }[], ref: string) {
  const value = ref.trim();
  return (
    items.find((candidate) => candidate.name === value) ??
    items.find((candidate) => String(candidate.seq) === value)
  );
}

function itemSeqIn(
  items: readonly { seq: number; name: string }[],
  ref: string,
  missing: (value: string) => string,
): ItemSeq {
  const value = ref.trim();
  const item = itemIn(items, ref);
  if (!item) {
    throw new GameError("invalid_action", missing(value));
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
      const fromAnchor =
        request.fromAnchor === undefined
          ? {}
          : { fromAnchorKey: anchorKeyOf(stage, request.fromAnchor) };
      if (request.targetStageSeq !== undefined) {
        return {
          kind: "move",
          targetStageSeq: parseStageSeq(request.targetStageSeq, "move 的 targetStageSeq"),
          ...fromAnchor,
        };
      }
      const raw = request.to ?? "";
      try {
        return {
          kind: "move",
          targetStageSeq: stageSeqOf(findStage(state, raw).seq),
          ...fromAnchor,
        };
      } catch {
        return { kind: "move", targetStageName: raw, ...fromAnchor };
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
      const resolved = request.items.map((ref) => ({
        ref: ref.trim(),
        item: itemIn(target.items, ref),
      }));
      const missing = resolved
        .filter((entry) => entry.item === undefined)
        .map((entry) => entry.ref);
      if (missing.length > 0) {
        throw new GameError(
          "invalid_action",
          `${target.name}身上没有这些道具: ${missing.join("、")}`,
        );
      }
      const itemSeqs = resolved.flatMap((entry) =>
        entry.item === undefined ? [] : [itemSeqOf(entry.item.seq)],
      );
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
      };
    case "fit":
      return {
        kind: "fit",
        itemSeq: itemSeqIn(actor.items, request.item, (value) => `actor 没有这件道具: ${value}`),
        targetAnchorKey: anchorKeyOf(stage, request.anchor),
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

/** 玩家入口的依赖：结算的那份加上台词审核器。 */
export type PlayerActionOptions = SettleActorPlanOptions & { judge?: DialogueJudge };

export async function submitPlayerTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  request: PlayerTurnRequest,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  const { stage } = stageOfActor(state, actor.id);
  let plan: ActorPlan;
  try {
    plan = normalizeActorPlan(planOf(state, actor, request, stage));
  } catch (error) {
    if (!(error instanceof GameError)) {
      throw error;
    }
    const trace =
      options.trace ??
      createTurnTrace({ game: state.game, user: state.game.ownerUsername, turnKind: "player" });
    const result = await settleActorPlan(db, state.game.id, actor.id, null, true, {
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

  const result = await settleActorPlan(db, state.game.id, actor.id, plan, true, {
    ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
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
    ...(result.killed === undefined ? {} : { killed: result.killed }),
    ...(result.appearanceDue === undefined ? {} : { appearanceDue: result.appearanceDue }),
    ...(result.affixFollowUps === undefined ? {} : { affixFollowUps: result.affixFollowUps }),
  };
}
