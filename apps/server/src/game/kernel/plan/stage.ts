import type { StageAction } from "../actor-action";

/** 舞台一个回合的仲裁计划：按提交顺序更新 environment 或向 world 发通知。 */
export type StagePlan = {
  actions: StageAction[];
};
