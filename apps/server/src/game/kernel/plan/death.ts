import type { DeathAction } from "../death-action";

/** 死亡时跑一次的计划：只含死亡动作，空计划合法。 */
export type DeathPlan = {
  actions: DeathAction[];
};
