/** 通路实体的文本投影：名字、现状、挂载道具与连通方向；可见范围由调用方传入。 */

import type { PassageState, StageGateState } from "../kernel/stage-gate";
import {
  type AttachedItemLevel,
  describeAttachedItems,
  describeAttachedItemsIndex,
} from "./attached-items";

/** 通路行上的通道注释；只给 stage / actor 提示词按各自可见范围传入。 */
export type GatePassage = { targetName: string; passage: PassageState; stageSeq?: number };

/** 通路实体的统一渲染：名字与 key、现状、挂载道具文本与连通方向。 */
export function describeStageGates(
  gates: readonly StageGateState[],
  passages?: ReadonlyMap<string, readonly GatePassage[]>,
  options: { items?: AttachedItemLevel } = {},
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
      lines.push(
        ...(options.items === "index"
          ? describeAttachedItemsIndex(gate.items)
          : describeAttachedItems(gate.items)),
      );
      return lines;
    })
    .join("\n");
}
