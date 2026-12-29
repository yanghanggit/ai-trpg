import { WORLD_TOOL_NAMES } from "./tool-names";
/**
 * world 裁决动作的工具契约：模型看得见的形状 + 把参数变回 `WorldAction` 的解析器。
 *
 * 只读的舞台视图也在这里，连同它读出来的舞台文本：world 是 god view，读任意舞台的
 * 完整视图（含 profile 与 environment），不按观察者脱敏。落账见 `./arbitrate.ts`，
 * 编排见 `./prompt.ts`。
 */

import type { ToolDefinition } from "../../../llm/types";
import { GameError } from "../../errors";
import { parseStageSeq, type StageSeq } from "../../kernel/addressing/refs";
import type { GameStateSlice } from "../../kernel/game-state";
import type { WorldAction } from "../../kernel/plan/world";
import { isAlive } from "../../lookup";
import { describeStageAnchorsSection } from "../../stage-state/anchors";
import { describeStageGates } from "../../stage-state/gates";
import { adjacentStageNames } from "../../stage-state/neighbors";

export function buildWorldLookStageTool(state: GameStateSlice): ToolDefinition {
  return {
    type: "function",
    function: {
      name: WORLD_TOOL_NAMES.lookStage,
      description:
        "查看当前世界中某个舞台的设定、环境、角色、可交互锚点及其上的道具、通路与可选布景、以及可去方向。只读，可多次调用。",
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

/** 构造 world 向 stage 下发裁决的工具。 */
export function buildNotifyStageTool(stageSeqs: readonly StageSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: WORLD_TOOL_NAMES.notifyStage,
      description:
        "把一条世界裁决或世界级变化下发给指定舞台，写入该舞台 memory，供其下一回合读取。",
      parameters: {
        type: "object",
        properties: {
          stageSeq: {
            type: "integer",
            description: "接收世界裁决的舞台序号",
            ...(stageSeqs.length > 0 ? { enum: [...stageSeqs] } : {}),
          },
          content: {
            type: "string",
            description: "世界裁决或跨舞台变化；写清楚舞台应知道什么。",
          },
        },
        required: ["stageSeq", "content"],
      },
    },
  };
}

/** 解析下发裁决。 */
export function parseNotifyStage(args: Record<string, unknown>): WorldAction {
  const stageSeq = parseStageSeq(args.stageSeq, `${WORLD_TOOL_NAMES.notifyStage} 的 stageSeq`);
  const content = typeof args.content === "string" ? args.content.trim() : "";
  if (content.length === 0) {
    throw new GameError("invalid_action", `${WORLD_TOOL_NAMES.notifyStage} 需要非空 content`);
  }
  return { kind: "notify_stage", stageSeq, content };
}

/** 构造 world 的终止工具。 */
export function buildFinishWorldTurnTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: WORLD_TOOL_NAMES.finishTurn,
      description: "收尾：本轮写入的通知按加入顺序落账。",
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
${describeStageAnchorsSection(stage.anchors)}

通路：
${describeStageGates(stage.gates)}
可去：${moves.length === 0 ? "无" : moves.join("、")}`;
}
