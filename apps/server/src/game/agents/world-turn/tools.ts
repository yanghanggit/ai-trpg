import { WORLD_TURN_TOOL_NAMES } from "./tool-names";
/**
 * world 回合的非动作工具：读任意舞台与终结。
 *
 * 只读的舞台视图也在这里，连同它读出来的舞台文本：world 是 god view，读任意舞台的
 * 完整视图（含 profile 与 environment），不按观察者脱敏。动作工具契约在
 * `actions/world/notify-stage.ts`，落账见 `./arbitrate.ts`，编排见 `./prompt.ts`。
 */

import type { ToolDefinition } from "../../../llm/types";
import type { StageSeq } from "../../kernel/addressing/refs";
import type { GameStateSlice } from "../../kernel/game-state";
import { isAlive } from "../../lookup";
import { describeStageGates } from "../../stage-state/gates";
import { adjacentStageNames } from "../../stage-state/neighbors";
import { describeStageZonesSection } from "../../stage-state/zones";

export function buildWorldLookStageTool(state: GameStateSlice): ToolDefinition {
  return {
    type: "function",
    function: {
      name: WORLD_TURN_TOOL_NAMES.lookStage,
      description:
        "查看当前世界中某个舞台的设定、环境、角色、区域与通路及其挂载道具（含布景）、以及可去方向。只读，可多次调用。",
      parameters: {
        type: "object",
        properties: {
          stageSeq: {
            type: "integer",
            enum: state.world.stages.map((stage) => stage.seq),
            description: "要查看的舞台序号",
          },
        },
        required: ["stageSeq"],
      },
    },
  };
}

/** 构造 world 的终止工具。 */
export function buildFinishWorldTurnTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: WORLD_TURN_TOOL_NAMES.finishTurn,
      description: "终结：本回合写入的通知按加入顺序落账。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

/** world 视角：可查看任意舞台，名字与 environment 原样输出。 */
export function describeStageForWorld(state: GameStateSlice, stageSeq: StageSeq): string {
  const stage = state.world.stages.find((candidate) => candidate.seq === stageSeq);
  if (!stage) {
    return `错误：舞台不存在（舞台序号 ${stageSeq}）`;
  }
  const moves = adjacentStageNames(state, stage.id);
  const actors =
    stage.actors.length === 0
      ? "无"
      : stage.actors
          .map((actor) => `${actor.name}${isAlive(actor) ? "" : "（已死亡）"}`)
          .join("、");
  return `舞台：${stage.name}
${stage.profile}
${stage.environment}
角色：${actors}
${describeStageZonesSection(stage.zones)}

通路：
${describeStageGates(stage.gates)}
可去：${moves.length === 0 ? "无" : moves.join("、")}`;
}
