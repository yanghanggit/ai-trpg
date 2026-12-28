import { MEMORY_KINDS } from "../../memory/kinds";
import { type AddressLookup, mentionOf } from "../addressing/projection";
import { renderWitnessTemplate } from "../witness";
import { withAppearances } from "./text";
import type { ObservationView, StageRef, WitnessObservation } from "./types";

/** 词缀见证的逐观察者渲染：引用段按收件人填，末尾补外观行。 */
export function renderWitness(
  stage: StageRef,
  observation: WitnessObservation,
  itemName: string | undefined,
  observerId: string,
  address: AddressLookup,
): ObservationView {
  const sourceAddress = address(observation.sourceActorId);
  const sourceRef = observerId === observation.sourceActorId ? "你" : mentionOf(sourceAddress);
  const targetAddress =
    observation.target?.kind === "actor" ? address(observation.target.actorId) : undefined;
  const targetRef =
    observation.target?.kind === "actor"
      ? observerId === observation.target.actorId
        ? "你"
        : mentionOf(address(observation.target.actorId))
      : undefined;
  const content = renderWitnessTemplate(observation.template, {
    source: sourceRef,
    ...(targetRef ? { target: targetRef } : {}),
    ...(observation.target?.kind === "anchor" ? { anchor: observation.target.name } : {}),
    item: itemName ?? "它",
  });
  const mentioned = [sourceAddress, ...(targetAddress ? [targetAddress] : [])];
  return {
    content: withAppearances(content, mentioned),
    metadata: {
      kind: MEMORY_KINDS.actionObservation,
      stageId: stage.id,
      sourceActorId: observation.sourceActorId,
      ...(observation.target?.kind === "actor"
        ? { targetActorId: observation.target.actorId }
        : {}),
      ...(observation.target?.kind === "anchor" ? { targetAnchor: observation.target.name } : {}),
      ...(itemName ? { itemName } : {}),
      affixName: observation.affixName,
      witness: true,
    },
  };
}
