import { WORLD_ACTION_TOOL_NAMES } from "../../actions/tool-names";
import { renderTurnClock } from "../../kernel/turn-clock";
import { isAlive } from "../../lookup";
import { DEFAULT_WORLD_MAX_ITERATIONS } from "../loop-defaults";
import type { WorldTurnContext } from "./context";
import { WORLD_TURN_TOOL_NAMES } from "./tool-names";

/**
 * world 本回合的全局观察与裁决规则。
 *
 * 舞台报告不在提示词里：它们已经写进 world memory，这一回合要读的是记忆。
 * 工具名一律从名字表里取，改名字不会在提示词里留下旧词。
 */
export function buildWorldTurnInput(
  context: WorldTurnContext,
  maxIterations: number = DEFAULT_WORLD_MAX_ITERATIONS,
): string {
  const { state, allowed } = context;
  const lookStage = WORLD_TURN_TOOL_NAMES.lookStage;
  const notifyStage = WORLD_ACTION_TOOL_NAMES.notify_stage;
  const finishTurn = WORLD_TURN_TOOL_NAMES.finishTurn;
  const canNotify = allowed.includes("notify_stage");
  const stageLines = state.world.stages
    .map((stage) => {
      const actors =
        stage.actors.length === 0
          ? "无"
          : stage.actors
              .map((actor) => `${actor.name}${isAlive(actor) ? "" : "（已死亡）"}`)
              .join("、");
      return `### ${stage.name}（舞台序号 ${stage.seq}）

${stage.profile}

${stage.environment}

角色：${actors}`;
    })
    .join("\n\n");
  const taskLines = [
    `1. 读：需要核对细节时用 ${lookStage} 按舞台序号查任意舞台，可多次调用。`,
    ...(canNotify
      ? [
          `2. 裁决：要让某个舞台知道变化，就用 ${notifyStage} 按舞台序号写入它的 memory，写清发生了什么、要它裁决什么；没有世界级事实就直接终结，不要为走完流程编造通知。每个舞台本回合只落一份裁决：多件事合写，同一舞台多次下发以后一次为准。`,
        ]
      : ["2. 裁决：本世界不能向舞台下发通知，本回合只判断有没有世界级事实。"]),
    `3. 终结：${finishTurn} 与写动作在同一回复里调用。不调用则推理跑到迭代上限，落账最后一次写入。`,
  ];

  return `# 世界状态

## 当前时间
${renderTurnClock(state.game.turnClock)}

## 世界
${state.world.name}

## 舞台
${stageLines}

# 本回合任务

舞台通知已经在 world memory 里：这一回合读记忆，裁决世界级事实与跨舞台后果。

约束：每个舞台本回合一份通知、${maxIterations} 次推理。

${taskLines.join("\n")}`;
}
