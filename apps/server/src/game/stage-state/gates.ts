/** 通路实体的文本投影：名字、现状、可选布景与连通方向；可见范围由调用方传入。 */

import { itemChoiceOf } from "../item-state/choice";
import { describeItemText } from "../item-state/describe";
import type { StageState } from "../kernel/actor-state";
import { ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemChoice } from "../kernel/item-state";
import type { PassageState, StageGateState } from "../kernel/stage-gate";

/** 通路行上的通道注释；只给 stage / actor 提示词按各自可见范围传入。 */
export type GatePassage = { targetName: string; passage: PassageState; stageSeq?: number };

/** 通路实体的统一渲染：名字与 key、现状、可选布景文本与连通方向。 */
export function describeStageGates(
  gates: readonly StageGateState[],
  passages?: ReadonlyMap<string, readonly GatePassage[]>,
): string {
  if (gates.length === 0) {
    return "无";
  }
  return gates
    .flatMap((gate) => {
      const notes = passages?.get(gate.key);
      const note =
        notes === undefined || notes.length === 0
          ? ""
          : `（通道：${notes
              .map((item) => {
                const target =
                  item.stageSeq === undefined
                    ? item.targetName
                    : `${item.targetName}（舞台序号 ${item.stageSeq}）`;
                return `${target}，${item.passage === "sealed" ? "未开启" : "已开启"}`;
              })
              .join("；")}）`;
      const lines = [`- ${gate.name}（key：${gate.key}）${note}`];
      if (gate.situation !== undefined) {
        lines.push(`  现状：${gate.situation}`);
      }
      if (gate.scenery !== undefined) {
        const scenery = gate.scenery;
        lines.push(
          `  布景：${scenery.name}（道具序号 ${scenery.seq}，${ITEM_KIND_LABELS[scenery.kind]}）：${describeItemText(scenery)}`,
        );
      }
      return lines;
    })
    .join("\n");
}

/** 通路与可选布景的候选：use / fit 按道具序号指认布景。 */
export function stageSceneryChoices(stage: Pick<StageState, "gates">): ItemChoice[] {
  return stage.gates.flatMap((gate) => (gate.scenery ? [itemChoiceOf(gate.scenery)] : []));
}
