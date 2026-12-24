import { DEFAULT_WORLD_MAX_ROUNDS } from "../../default-rounds";
import { renderTurnClock } from "../../kernel/clock";
import { MAX_WORLD_NOTIFICATIONS_PER_TURN } from "../../kernel/limits";
import type { GameStateSlice } from "../../kernel/types";
import { isAlive } from "../../lookup";
import { WORLD_TOOL_NAMES } from "./tool-names";

/**
 * world 本轮的全局观察与裁决规则。
 *
 * 舞台报告不在提示词里：它们已经写进 world memory，这一轮要读的是记忆。
 * 工具名一律从名字表里取，改名字不会在提示词里留下旧词。
 */
export function buildWorldTurnInput(
  state: GameStateSlice,
  maxRounds: number = DEFAULT_WORLD_MAX_ROUNDS,
): string {
  const lookStage = WORLD_TOOL_NAMES.lookStage;
  const notifyStage = WORLD_TOOL_NAMES.notifyStage;
  const finishTurn = WORLD_TOOL_NAMES.finishTurn;
  const canNotify = state.world.actions.includes("notify_stage");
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
    `1. 读：需要核对细节时用 ${lookStage} 按舞台序号查任意舞台，可多次调用，不占通知额度。`,
    ...(canNotify
      ? [
          `2. 裁决：要让某个舞台知道变化，就用 ${notifyStage} 按舞台序号写入它的 memory，写清发生了什么、要它裁决什么；没有世界级事实就直接收尾，不要为走完流程编造通知。`,
        ]
      : ["2. 裁决：本世界不能向舞台下发通知，本轮只判断有没有世界级事实。"]),
    `3. 收尾：${finishTurn} 与写动作在同一回复里调用。不调用则推理跑到轮数上限，落账最后一次写入。`,
  ];

  return `# 世界状态

## 当前时间
${renderTurnClock(state.game.clock)}

## 世界
${state.world.name}

## 舞台
${stageLines}

# 本轮任务

舞台通知已经在 world memory 里：这一轮读记忆，裁决世界级事实与跨舞台后果。

约束：最多 ${MAX_WORLD_NOTIFICATIONS_PER_TURN} 条通知、${maxRounds} 轮推理。

${taskLines.join("\n")}`;
}
