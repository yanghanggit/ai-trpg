/**
 * 把「现在第几次推理」接到阶段回调上。
 *
 * 一次迭代一次模型调用，这是 planner 循环能给出的最细粒度；三个回合层共用这一句，
 * 免得每个推理 loop 调用点各写一遍同样的 lambda。
 */

import type { TurnStepReporter } from "../kernel/game-state";

export function iterationProgress(onStep: TurnStepReporter | undefined): {
  onIteration?: (iteration: number, maxIterations: number) => void;
} {
  if (onStep === undefined) {
    return {};
  }
  return {
    onIteration: (iteration: number, maxIterations: number) => {
      onStep("planning", `第 ${iteration}/${maxIterations} 次推理`);
    },
  };
}
