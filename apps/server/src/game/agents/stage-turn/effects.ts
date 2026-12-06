import { type TraceContext, traceEvent } from "../../../debug/trace";
import { GameError } from "../../errors";
import type { StageEventMetadata } from "../../kernel/observation-text";
import { effectIsVisible, type StatusEffect } from "../../kernel/status-effects";
import type { StageAction, StageEffectOutcome } from "../../kernel/types";
import { appendWorldNotification } from "../../memory/world-channel";
import { appendSelfObservation, appendStageMemory } from "../../observations";
import { setActorStatusEffects } from "../../persistence/actors";
import { openPassage } from "../../persistence/edges";
import { appendPublicMessage } from "../../persistence/game-messages";
import { deleteStageItemsByAnchor } from "../../persistence/items";
import type { ActorRow, Executor, StageRow, WorldRow } from "../../persistence/rows";
import { setStageAnchors, setStageEnvironment } from "../../persistence/stages";
import { type AnchorChange, describeStoredAnchors, isAnchorWrite } from "./anchors";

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

/** 一条已解析好的施予：谁、哪条效果、是新增还是刷新。 */
export type StageEffectChange = {
  action: Extract<StageAction, { kind: "apply_status_effect" }>;
  actor: ActorRow;
  effect: StatusEffect;
  /** 目标身上已经有同 key：只刷新时长，文本与数值保持原样。 */
  refresh: boolean;
};

/** 落账一条施予；返回值交给调用方决定要不要补外观重算。 */
async function applyStatusEffectChange(
  tx: Executor,
  input: {
    gameId: string;
    stage: StageRow;
    change: StageEffectChange;
    trace: TraceContext | undefined;
  },
): Promise<StageEffectOutcome> {
  const { gameId, stage, change, trace } = input;
  const { actor, effect, refresh } = change;
  const outcome = (state: StageEffectOutcome["change"]): StageEffectOutcome => ({
    actorId: actor.id,
    actorName: actor.name,
    effectName: effect.name,
    change: state,
    appearanceChanged: state === "added" && effectIsVisible(effect),
  });
  // 时长也还是满的：不写库、不写事件、不写观察。
  if (
    refresh &&
    actor.statusEffects.some(
      (current) => current.key === effect.key && current.duration === effect.duration,
    )
  ) {
    await traceEvent(trace, {
      event: "applied",
      actionKind: change.action.kind,
      feedback: `${effect.name} 已在 ${actor.name} 身上，时长未变`,
    });
    return outcome("unchanged");
  }
  const next = refresh
    ? actor.statusEffects.map((current) =>
        current.key === effect.key ? { ...current, duration: effect.duration } : current,
      )
    : [...actor.statusEffects, effect];
  await setActorStatusEffects(tx, actor.id, next, new Date());
  const moved = refresh ? "还没有消退" : "多了一条";
  await recordStageEvent(tx, {
    gameId,
    stageId: stage.id,
    content: `${stage.name}：${actor.name}身上的「${effect.name}」${moved}。`,
    meta: {
      eventKind: "effect_change",
      targetActorId: actor.id,
      effectName: effect.name,
      effectChange: refresh ? "refreshed" : "added",
    },
    actionKind: change.action.kind,
    trace,
  });
  // 只有新增写给当事人；刷新不重复说他已经知道的事。
  if (!refresh) {
    await appendSelfObservation(
      tx,
      gameId,
      stage.id,
      actor.id,
      `# 状态变化\n你身上多了「${effect.name}」：${effect.content}`,
      { effectName: effect.name, effectChange: "added" },
      trace,
    );
  }
  return outcome(refresh ? "refreshed" : "added");
}

/** 落账一条仲裁动作；上游已经校验过能力、上限与目标存在性。 */
export async function applyStageAction(
  tx: Executor,
  input: {
    gameId: string;
    world: WorldRow;
    stage: StageRow;
    stageByName: ReadonlyMap<string, StageRow>;
    anchorChange: AnchorChange | null;
    effectChanges: readonly StageEffectChange[];
    action: StageAction;
    trace: TraceContext | undefined;
  },
): Promise<StageEffectOutcome | undefined> {
  const { gameId, world, stage, stageByName, anchorChange, effectChanges, action, trace } = input;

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
    return applyStatusEffectChange(tx, { gameId, stage, change, trace });
  }

  if (action.kind === "open_passage") {
    const target = stageByName.get(action.targetStageName);
    if (!target) {
      throw new GameError("invalid_state", `通道目标舞台不存在: ${action.targetStageName}`);
    }
    const opened = await openPassage(tx, world.id, stage.id, target.id);
    if (!opened) {
      throw new GameError("invalid_state", `没有通往 ${target.name} 的未开启通道: ${stage.name}`);
    }
    const door =
      opened.anchorKey === undefined
        ? undefined
        : stage.anchors.find((anchor) => anchor.key === opened.anchorKey);
    await recordStageEvent(tx, {
      gameId,
      stageId: stage.id,
      content: `${stage.name}通往${target.name}的通道开启了${door ? `（${door.label}）` : ""}。`,
      meta: { eventKind: "passage_change", targetStageId: target.id },
      actionKind: action.kind,
      trace,
    });
    return;
  }

  if (isAnchorWrite(action)) {
    if (!anchorChange || anchorChange.action !== action) {
      throw new GameError("invalid_state", "锚点变更没有通过校验");
    }
    if (anchorChange.removedAnchorKey !== undefined) {
      await deleteStageItemsByAnchor(tx, stage.id, anchorChange.removedAnchorKey);
    }
    await setStageAnchors(tx, stage.id, anchorChange.anchors);
    await recordStageEvent(tx, {
      gameId,
      stageId: stage.id,
      content: `${stage.name}的锚点发生了变化。\n${anchorChange.summary}\n${describeStoredAnchors(anchorChange.anchors, anchorChange.itemsByAnchor)}`,
      meta: { eventKind: "anchor_change" },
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
