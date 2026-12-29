import { type TraceContext, traceEvent } from "../../../debug/trace";
import { claimIdentity, renameIdentity } from "../../entity-identity/registry";
import { GameError } from "../../errors";
import type { StageAction } from "../../kernel/actor-action";
import type { StageEffectOutcome } from "../../kernel/game-state";
import { effectChangeText } from "../../kernel/observation-text/action";
import type { StageEventMetadata } from "../../kernel/observation-text/types";
import { effectParticipatesInAppearance, type StatusEffect } from "../../kernel/status-effects";
import { appendWorldNotification } from "../../memory/world-channel";
import { appendSelfObservation, appendStageMemory } from "../../observations/direct";
import { setActorStatusEffects } from "../../persistence/actors";
import { openPassage } from "../../persistence/edges";
import { appendPublicMessage } from "../../persistence/game-messages";
import { deleteStageItemsByAnchor } from "../../persistence/items";
import type { ActorRow, Executor, StageRow, WorldRow } from "../../persistence/rows";
import { setStageAnchors, setStageEnvironment, setStageGates } from "../../persistence/stages";
import {
  type AnchorChange,
  type AnchorWrite,
  describeAnchorEntries,
  isAnchorWrite,
} from "./anchors";
import type { GateEntry, GateWrite } from "./gates";

/**
 * 一次舞台级事件的三个落点：公共事件、舞台记忆、轨迹。
 *
 * 仲裁的每个分支都要落这三样，顺序也固定；抽成一处，免得某个分支漏掉记忆或轨迹。
 */
async function recordStageEvent(
  tx: Executor,
  input: {
    gameId: string;
    stageId: string;
    content: string;
    meta: StageEventMetadata;
    actionKind: StageAction["kind"];
    trace: TraceContext | undefined;
  },
): Promise<void> {
  await appendPublicMessage(tx, input.gameId, null, {
    kind: input.meta.eventKind,
    stageId: input.stageId,
    content: input.content,
  });
  await appendStageMemory(
    tx,
    input.gameId,
    input.stageId,
    `# 舞台事件\n${input.content}`,
    input.meta,
    input.trace,
  );
  await traceEvent(input.trace, {
    event: "applied",
    actionKind: input.actionKind,
    feedback: input.content,
  });
}

/** 一条已解析好的施予：谁、哪条效果。 */
export type StageEffectChange = {
  action: Extract<StageAction, { kind: "apply_status_effect" }>;
  actor: ActorRow;
  effect: StatusEffect;
};

/** 本轮已经落上的效果：一个人可能被施予多次，后一次必须看得见前一次。 */
export type StageEffectState = Map<string, StatusEffect[]>;

/** 落账一条施予：刷新只改时长、不认新名字；返回值决定是否补外观重算。 */
async function applyStatusEffectChange(
  tx: Executor,
  input: {
    gameId: string;
    stage: StageRow;
    change: StageEffectChange;
    effectState: StageEffectState;
    trace: TraceContext | undefined;
  },
): Promise<StageEffectOutcome> {
  const { gameId, stage, change, effectState, trace } = input;
  const { actor, effect: incoming } = change;
  const current = effectState.get(actor.id) ?? [...actor.statusEffects];
  const carried = current.find((item) => item.key === incoming.key);

  // 刷新只改时长，其余字段以已挂着的那条为准。
  if (carried !== undefined) {
    const outcome = (state: StageEffectOutcome["change"]): StageEffectOutcome => ({
      actorId: actor.id,
      actorName: actor.name,
      effectName: carried.name,
      change: state,
      appearanceChanged: false,
    });
    // 时长相同：不写库、不写事件、不写观察。
    if (carried.duration === incoming.duration) {
      await traceEvent(trace, {
        event: "applied",
        actionKind: change.action.kind,
        feedback: `${carried.name} 已在 ${actor.name} 身上，时长未变`,
      });
      return outcome("unchanged");
    }
    // 补登记已挂着的那条：开发期直挂的效果没经过这里占名。
    await claimIdentity(tx, {
      gameId,
      kind: "statusEffect",
      key: carried.key,
      name: carried.name,
      errorCode: "invalid_action",
    });
    const next = current.map((item) =>
      item.key === carried.key ? { ...item, duration: incoming.duration } : item,
    );
    effectState.set(actor.id, next);
    await setActorStatusEffects(tx, actor.id, next, new Date());
    await recordStageEvent(tx, {
      gameId,
      stageId: stage.id,
      content: `${stage.name}：${actor.name}身上的「${carried.name}」还没有消退。`,
      meta: {
        eventKind: "effect_change",
        targetActorId: actor.id,
        effectName: carried.name,
        effectChange: "refreshed",
      },
      actionKind: change.action.kind,
      trace,
    });
    await appendSelfObservation(
      tx,
      gameId,
      stage.id,
      actor.id,
      effectChangeText(carried.name, carried.content, "refreshed"),
      { effectName: carried.name, effectChange: "refreshed" },
      trace,
    );
    return outcome("refreshed");
  }

  await claimIdentity(tx, {
    gameId,
    kind: "statusEffect",
    key: incoming.key,
    name: incoming.name,
    errorCode: "invalid_action",
  });
  const next = [...current, incoming];
  effectState.set(actor.id, next);
  await setActorStatusEffects(tx, actor.id, next, new Date());
  await recordStageEvent(tx, {
    gameId,
    stageId: stage.id,
    content: `${stage.name}：${actor.name}身上的「${incoming.name}」多了一条。`,
    meta: {
      eventKind: "effect_change",
      targetActorId: actor.id,
      effectName: incoming.name,
      effectChange: "added",
    },
    actionKind: change.action.kind,
    trace,
  });
  await appendSelfObservation(
    tx,
    gameId,
    stage.id,
    actor.id,
    effectChangeText(incoming.name, incoming.content, "added"),
    { effectName: incoming.name, effectChange: "added" },
    trace,
  );
  return {
    actorId: actor.id,
    actorName: actor.name,
    effectName: incoming.name,
    change: "added",
    appearanceChanged: effectParticipatesInAppearance(incoming),
  };
}

/** 落账一条仲裁动作；上游已经校验过能力、上限与目标存在性。 */
export async function applyStageAction(
  tx: Executor,
  input: {
    gameId: string;
    world: WorldRow;
    stage: StageRow;
    stageBySeq: ReadonlyMap<number, StageRow>;
    anchorChanges: ReadonlyMap<AnchorWrite, AnchorChange>;
    gateChanges: ReadonlyMap<GateWrite, { gates: GateEntry[]; summary: string }>;
    effectChanges: readonly StageEffectChange[];
    effectState: StageEffectState;
    action: StageAction;
    trace: TraceContext | undefined;
  },
): Promise<StageEffectOutcome | undefined> {
  const {
    gameId,
    world,
    stage,
    stageBySeq,
    anchorChanges,
    gateChanges,
    effectChanges,
    effectState,
    action,
    trace,
  } = input;

  if (action.kind === "submit_environment") {
    if (action.environment !== stage.environment) {
      await setStageEnvironment(tx, stage.id, action.environment);
      await recordStageEvent(tx, {
        gameId,
        stageId: stage.id,
        content: `${stage.name}的环境发生了变化。\n${action.environment}`,
        meta: { eventKind: "environment_change" },
        actionKind: action.kind,
        trace,
      });
    }
    return;
  }

  if (action.kind === "apply_status_effect") {
    const change = effectChanges.find((candidate) => candidate.action === action);
    if (!change) {
      throw new GameError("invalid_state", "状态效果没有通过校验");
    }
    return applyStatusEffectChange(tx, { gameId, stage, change, effectState, trace });
  }

  if (action.kind === "open_passage") {
    const target = stageBySeq.get(action.targetStageSeq);
    if (!target) {
      throw new GameError(
        "invalid_state",
        `通道目标舞台不存在（舞台序号 ${action.targetStageSeq}）`,
      );
    }
    const opened = await openPassage(tx, world.id, stage.id, target.id);
    if (!opened) {
      throw new GameError("invalid_state", `没有通往 ${target.name} 的未开启通道: ${stage.name}`);
    }
    const gate = stage.gates.find((candidate) => candidate.key === opened.gateKey);
    await recordStageEvent(tx, {
      gameId,
      stageId: stage.id,
      content: `${stage.name}通往${target.name}的通道开启了${gate ? `（${gate.name}）` : ""}。`,
      meta: { eventKind: "passage_change", targetStageId: target.id },
      actionKind: action.kind,
      trace,
    });
    return;
  }

  if (isAnchorWrite(action)) {
    const anchorChange = anchorChanges.get(action);
    if (!anchorChange) {
      throw new GameError("invalid_state", "锚点变更没有通过校验");
    }
    if (anchorChange.removedAnchorKey !== undefined) {
      await deleteStageItemsByAnchor(tx, stage.id, anchorChange.removedAnchorKey);
    }
    await setStageAnchors(tx, stage.id, anchorChange.anchors);
    await recordStageEvent(tx, {
      gameId,
      stageId: stage.id,
      content: `${stage.name}的锚点发生了变化。\n${anchorChange.summary}\n${describeAnchorEntries(anchorChange.anchors, anchorChange.itemsByAnchor)}`,
      meta: { eventKind: "anchor_change" },
      actionKind: action.kind,
      trace,
    });
    return;
  }

  if (action.kind === "update_gate") {
    const gateChange = gateChanges.get(action);
    if (!gateChange) {
      throw new GameError("invalid_state", "通路更新没有通过校验");
    }
    const updatedGate = gateChange.gates.find((gate) => gate.key === action.targetGateKey);
    if (!updatedGate) {
      throw new GameError("invalid_state", "通路更新没有通过校验");
    }
    await renameIdentity(tx, {
      gameId,
      kind: "gate",
      key: updatedGate.key,
      name: updatedGate.name,
      errorCode: "invalid_action",
    });
    await setStageGates(tx, stage.id, gateChange.gates);
    await recordStageEvent(tx, {
      gameId,
      stageId: stage.id,
      content: `${stage.name}的通路发生了变化。\n${gateChange.summary}`,
      meta: { eventKind: "gate_change" },
      actionKind: action.kind,
      trace,
    });
    return;
  }

  await appendWorldNotification(tx, gameId, world.id, stage, action.notification, trace);
  await appendStageMemory(
    tx,
    gameId,
    stage.id,
    `# 舞台事件\n${stage.name}向世界发出通知：${action.notification}`,
    { eventKind: "world_notification" },
    trace,
  );
  await traceEvent(trace, {
    event: "applied",
    actionKind: action.kind,
    feedback: action.notification,
  });
}
