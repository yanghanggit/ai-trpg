import type { TraceContext } from "../../debug/trace";
import { GameError } from "../errors";
import { findTextLeaks } from "../kernel/addressing/guard";
import { type AddressLookup, actionRef, mentionOf } from "../kernel/addressing/projection";
import type { AffixTrigger } from "../kernel/affixes";
import { withAppearances } from "../kernel/observation-text/text";
import type { ObservationView } from "../kernel/observation-text/types";
import {
  hasWitnessRef,
  renderWitnessTemplate,
  type WitnessTemplate,
  witnessTemplateText,
} from "../kernel/witness";
import { listStageActorViews } from "../lookup";
import { MEMORY_KINDS } from "../memory/kinds";
import { appendCustomObservation } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { Executor, StageRow } from "../persistence/rows";

/**
 * 见证事件：静态 `witness` op 与 agent 的见证工具共用同一份结构化事实。
 *
 * 文本段不含名字；引用段由引擎按收件人各自渲染，避免推理端把真名烧进别人的记忆。
 */
export type WitnessTarget = { kind: "actor"; actorId: string } | { kind: "anchor"; name: string };

export type WitnessEvent = {
  affixName: string;
  sourceActorId: string;
  target?: WitnessTarget;
  template: WitnessTemplate;
  visibility: "stage" | "target";
};

/** 模板引用的目标必须与事件的目标形态一致。 */
export function assertWitnessTargetMatches(event: WitnessEvent): void {
  if (hasWitnessRef(event.template, "target") && event.target?.kind !== "actor") {
    throw new GameError("invalid_action", "见证模板引用了 target，但没有角色目标");
  }
  if (hasWitnessRef(event.template, "anchor") && event.target?.kind !== "anchor") {
    throw new GameError("invalid_action", "见证模板引用了 anchor，但没有锚点目标");
  }
}

/**
 * 逐观察者渲染：目标本人用「你」，其余用各自称呼投影；
 * 句子末尾补外观行，外观不冒充名字。
 */
export function renderWitness(
  stage: { id: string },
  event: WitnessEvent,
  itemName: string | undefined,
  observerId: string,
  address: AddressLookup,
): ObservationView {
  const sourceAddress = address(event.sourceActorId);
  const sourceRef = observerId === event.sourceActorId ? "你" : mentionOf(sourceAddress);
  const targetAddress = event.target?.kind === "actor" ? address(event.target.actorId) : undefined;
  const targetRef =
    event.target?.kind === "actor"
      ? observerId === event.target.actorId
        ? "你"
        : mentionOf(address(event.target.actorId))
      : undefined;
  const content = renderWitnessTemplate(event.template, {
    source: sourceRef,
    ...(targetRef ? { target: targetRef } : {}),
    ...(event.target?.kind === "anchor" ? { anchor: event.target.name } : {}),
    item: itemName ?? "它",
  });
  const mentioned = [sourceAddress, ...(targetAddress ? [targetAddress] : [])];
  return {
    content: withAppearances(content, mentioned),
    metadata: {
      kind: MEMORY_KINDS.actionObservation,
      stageId: stage.id,
      sourceActorId: event.sourceActorId,
      ...(event.target?.kind === "actor" ? { targetActorId: event.target.actorId } : {}),
      ...(event.target?.kind === "anchor" ? { targetAnchor: event.target.name } : {}),
      ...(itemName ? { itemName } : {}),
      affixName: event.affixName,
      witness: true,
    },
  };
}

export type AppendWitnessInput = {
  executor: Executor;
  gameId: string;
  action: AffixTrigger;
  stage: StageRow;
  source: { id: string; name: string };
  itemName?: string;
  event: WitnessEvent;
  /** 出手者视角的引用；用于把见证写成行动反馈。 */
  address?: AddressLookup;
  trace?: TraceContext;
};

/**
 * 写一次见证：公共事件流（可关）、stage memory、舞台观察，并返回出手者的反馈句。
 *
 * 发起者不写 observation：他的认知走行动反馈，同一事实在记忆里只有一条。
 */
export async function appendWitnessEvent(input: AppendWitnessInput): Promise<string> {
  const { executor, gameId, action, stage, source, itemName, event, trace } = input;
  assertWitnessTargetMatches(event);
  const views = await listStageActorViews(executor, stage.id);
  const names = views.map(({ actor }) => actor.name);
  const leaks = findTextLeaks(witnessTemplateText(event.template), names);
  if (leaks.length > 0) {
    throw new GameError(
      "invalid_action",
      `见证文本不能包含角色名: ${leaks.map((leak) => leak.token).join("、")}`,
    );
  }
  const target = event.target;
  const targetName =
    target?.kind === "actor"
      ? views.find(({ actor }) => actor.id === target.actorId)?.actor.name
      : undefined;
  const godContent = renderWitnessTemplate(event.template, {
    source: source.name,
    ...(targetName ? { target: targetName } : {}),
    ...(event.target?.kind === "anchor" ? { anchor: event.target.name } : {}),
    item: itemName ?? "它",
  });

  if (event.visibility === "stage") {
    await appendPublicMessage(executor, gameId, source.id, {
      kind: action,
      stageId: stage.id,
      ...(event.target?.kind === "actor" ? { targetActorId: event.target.actorId } : {}),
      content: godContent,
    });
  }
  await appendStageMemory(
    executor,
    gameId,
    stage.id,
    `# 舞台事件\n${godContent}`,
    {
      eventKind: action,
      ...(event.target?.kind === "actor" ? { targetActorId: event.target.actorId } : {}),
      ...(event.target?.kind === "anchor" ? { targetAnchor: event.target.name } : {}),
      ...(itemName ? { itemName } : {}),
      affixName: event.affixName,
      witness: true,
    },
    trace,
  );
  await appendCustomObservation(
    executor,
    gameId,
    stage.id,
    source.id,
    event.visibility === "target" && event.target?.kind === "actor"
      ? { type: "only", actorId: event.target.actorId }
      : { type: "stage" },
    (observerId, address) => renderWitness(stage, event, itemName, observerId, address),
    trace,
  );

  const targetRef =
    event.target?.kind === "actor"
      ? event.target.actorId === source.id
        ? "你"
        : input.address
          ? actionRef(input.address(event.target.actorId))
          : targetName
      : event.target?.kind === "anchor"
        ? event.target.name
        : undefined;
  return renderWitnessTemplate(event.template, {
    source: "你",
    ...(targetRef ? { target: targetRef } : {}),
    ...(event.target?.kind === "anchor" ? { anchor: event.target.name } : {}),
    item: itemName ?? "它",
  });
}
