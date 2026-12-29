import type { TraceContext } from "../../debug/trace";
import { GameError } from "../errors";
import { findTextLeaks } from "../kernel/addressing/guard";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import type { AffixTriggerKind } from "../kernel/affixes";
import { type MessageAudience, type ObservationAudience, STAGE_WIDE } from "../kernel/audience";
import {
  hasObservationTemplateRef,
  observationTemplateText,
  renderObservationTemplate,
} from "../kernel/observation-template";
import { renderTemplatedObservation } from "../kernel/observation-text/templated";
import type { TemplatedObservation } from "../kernel/observation-text/types";
import { listStageActorViews } from "../lookup";
import { appendPublicMessage } from "../persistence/game-messages";
import type { Executor, StageRow } from "../persistence/rows";
import { appendCustomObservation } from "./broadcast";
import { appendStageMemory } from "./direct";

/** 模板引用的目标必须与观察的目标形态一致；只写给目标的观察必须有角色目标。 */
export function assertObservationTarget(
  observation: TemplatedObservation,
  audience: MessageAudience,
): void {
  if (
    hasObservationTemplateRef(observation.template, "target") &&
    observation.target?.kind !== "actor"
  ) {
    throw new GameError("invalid_action", "观察模板引用了 target，但没有角色目标");
  }
  if (
    hasObservationTemplateRef(observation.template, "anchor") &&
    observation.target?.kind !== "anchor"
  ) {
    throw new GameError("invalid_action", "观察模板引用了 anchor，但没有锚点目标");
  }
  if (
    hasObservationTemplateRef(observation.template, "targetItem") &&
    observation.target?.kind !== "scenery"
  ) {
    throw new GameError("invalid_action", "观察模板引用了 targetItem，但没有布景目标");
  }
  if (audience === "private" && observation.target?.kind !== "actor") {
    throw new GameError("invalid_action", "只写给目标的观察需要角色目标");
  }
}

export type AppendTemplatedObservationInput = {
  executor: Executor;
  gameId: string;
  action: AffixTriggerKind;
  stage: StageRow;
  source: { id: string; name: string };
  itemName?: string;
  observation: TemplatedObservation;
  audience: MessageAudience;
  /** 出手者视角的引用；用于把观察写成行动反馈。 */
  address?: AddressLookup;
  trace?: TraceContext;
};

/**
 * 写一条观察模板产出的事实：公共事件流（可关）、舞台记忆、舞台观察，并返回出手者的反馈句。
 *
 * 发起者不写 observation：他的认知走行动反馈，同一事实在记忆里只有一条。
 */
export async function appendTemplatedObservation(
  input: AppendTemplatedObservationInput,
): Promise<string> {
  const { executor, gameId, action, stage, source, itemName, observation, audience, trace } = input;
  assertObservationTarget(observation, audience);
  const views = await listStageActorViews(executor, stage.id);
  const names = views.map(({ actor }) => actor.name);
  const leaks = findTextLeaks(observationTemplateText(observation.template), names);
  if (leaks.length > 0) {
    throw new GameError(
      "invalid_action",
      `观察模板文本不能包含角色名: ${leaks.map((leak) => leak.token).join("、")}`,
    );
  }
  const target = observation.target;
  const targetName =
    target?.kind === "actor"
      ? views.find(({ actor }) => actor.id === target.actorId)?.actor.name
      : undefined;
  const godContent = renderObservationTemplate(observation.template, {
    source: source.name,
    ...(targetName ? { target: targetName } : {}),
    ...(target?.kind === "anchor" ? { anchor: target.name } : {}),
    ...(target?.kind === "scenery" ? { targetItem: target.name } : {}),
    item: itemName ?? "它",
  });

  if (audience === "stage") {
    await appendPublicMessage(executor, gameId, source.id, {
      kind: action,
      stageId: stage.id,
      ...(target?.kind === "actor" ? { targetActorId: target.actorId } : {}),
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
      ...(target?.kind === "actor" ? { targetActorId: target.actorId } : {}),
      ...(target?.kind === "anchor" ? { targetAnchor: target.name } : {}),
      ...(target?.kind === "scenery" ? { targetItem: target.name } : {}),
      ...(itemName ? { itemName } : {}),
      affixName: observation.affixName,
    },
    trace,
  );
  const observationAudience: ObservationAudience =
    audience === "private" && target?.kind === "actor"
      ? { type: "private", actorId: target.actorId }
      : STAGE_WIDE;
  await appendCustomObservation(
    executor,
    gameId,
    stage.id,
    source.id,
    observationAudience,
    (observerId, address) =>
      renderTemplatedObservation(stage, observation, itemName, observerId, address),
    trace,
  );

  const targetRef =
    target?.kind === "actor"
      ? target.actorId === source.id
        ? "你"
        : input.address
          ? actionRef(input.address(target.actorId))
          : targetName
      : target?.kind === "anchor"
        ? target.name
        : target?.kind === "scenery"
          ? target.name
          : undefined;
  return renderObservationTemplate(observation.template, {
    source: "你",
    ...(targetRef ? { target: targetRef } : {}),
    ...(target?.kind === "anchor" ? { anchor: target.name } : {}),
    ...(target?.kind === "scenery" ? { targetItem: target.name } : {}),
    item: itemName ?? "它",
  });
}
