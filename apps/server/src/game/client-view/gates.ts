import type { StageState } from "../kernel/actor-state";
import { viewerItemOf } from "./project";
import type { ViewerGate, ViewerGatePassage } from "./types";

/** 通路的世界面投影；连通目标的名字由调用方按观察者规则给。 */
export function viewerGates(
  stage: Pick<StageState, "gates">,
  passagesOf: (gateKey: string) => ViewerGatePassage[] = () => [],
): ViewerGate[] {
  return stage.gates.map((gate) => ({
    key: gate.key,
    name: gate.name,
    ...(gate.situation === undefined ? {} : { situation: gate.situation }),
    ...(gate.scenery === undefined ? {} : { scenery: viewerItemOf(gate.scenery) }),
    passages: passagesOf(gate.key),
  }));
}
