import { stageSeqOf, UNNAMED_STAGE_LABEL } from "../kernel/addressing/refs";
import type { GameStateSlice } from "../kernel/game-state";
import type { ViewerGatePassage } from "./types";

/** 某舞台各通路的联通列表；名字由调用方按观察者规则给。 */
export function passagesOfStage(
  state: GameStateSlice,
  stageId: string,
  nameOf: (targetId: string) => string | null,
): (gateKey: string) => ViewerGatePassage[] {
  const byGate = new Map<string, ViewerGatePassage[]>();
  const add = (gateKey: string, targetId: string, passage: "open" | "sealed") => {
    const target = state.world.stages.find((stage) => stage.id === targetId);
    if (target === undefined) {
      return;
    }
    const list = byGate.get(gateKey) ?? [];
    const name = nameOf(target.id);
    list.push({
      stageId: target.id,
      stageSeq: stageSeqOf(target.seq),
      name,
      displayLabel: name ?? UNNAMED_STAGE_LABEL,
      passage,
    });
    byGate.set(gateKey, list);
  };
  for (const passage of state.world.passages) {
    if (passage.fromStageId === stageId && passage.forward !== "none") {
      add(passage.fromGateKey, passage.toStageId, passage.forward);
    }
    if (passage.toStageId === stageId && passage.backward !== "none") {
      add(passage.toGateKey, passage.fromStageId, passage.backward);
    }
  }
  return (gateKey) => byGate.get(gateKey) ?? [];
}
