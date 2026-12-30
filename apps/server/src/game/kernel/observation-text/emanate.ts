import { MEMORY_KINDS } from "../../memory/kinds";
import { type AddressLookup, mentionOf } from "../addressing/projection";
import { withAppearances } from "./text";
import type { EmanateObservation, ObservationView, StageRef } from "./types";

/**
 * 非语言公开表示：舞台内除发起者外所有人看到的同一句。
 *
 * 不是台词：不挂 `communicationKind` / `dialogue` 元数据，也不进台词审核与名字审计的台词口径。
 */
export function renderEmanate(
  stage: StageRef,
  observation: EmanateObservation,
  address: AddressLookup,
): ObservationView {
  const sourceAddress = address(observation.source.id);
  return {
    content: withAppearances(
      `# 舞台动态\n${mentionOf(sourceAddress)}发出（舞台：${stage.name}）：${observation.message}`,
      [sourceAddress],
    ),
    metadata: {
      kind: MEMORY_KINDS.actionObservation,
      stageId: stage.id,
      sourceActorId: observation.source.id,
    },
  };
}
