import { stageSeqOf, UNNAMED_STAGE_LABEL } from "../kernel/addressing/refs";
import type { GameStateSlice } from "../kernel/game-state";
import type { ViewerAnchorPassage } from "./types";

/** 某舞台各锚点的联通列表；名字由调用方按观察者规则给。 */
export function passagesOfStage(
  state: GameStateSlice,
  stageId: string,
  nameOf: (targetId: string) => string | null,
): (anchorKey: string) => ViewerAnchorPassage[] {
  const byAnchor = new Map<string, ViewerAnchorPassage[]>();
  const add = (anchorKey: string, targetId: string, passage: "open" | "sealed") => {
    const target = state.world.stages.find((stage) => stage.id === targetId);
    if (target === undefined) {
      return;
    }
    const list = byAnchor.get(anchorKey) ?? [];
    const name = nameOf(target.id);
    list.push({
      stageId: target.id,
      stageSeq: stageSeqOf(target.seq),
      name,
      displayLabel: name ?? UNNAMED_STAGE_LABEL,
      passage,
    });
    byAnchor.set(anchorKey, list);
  };
  for (const passage of state.world.passages) {
    if (passage.fromStageId === stageId && passage.forward !== "none") {
      add(passage.fromAnchorKey, passage.toStageId, passage.forward);
    }
    if (passage.toStageId === stageId && passage.backward !== "none") {
      add(passage.toAnchorKey, passage.fromStageId, passage.backward);
    }
  }
  return (anchorKey) => byAnchor.get(anchorKey) ?? [];
}
