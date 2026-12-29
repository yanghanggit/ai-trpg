import type { StageSeq } from "../addressing/refs";

/** world 对 stage 的下行动作；world 不结束游戏，生命周期只属于运维。 */
export type WorldAction = { kind: "notify_stage"; stageSeq: StageSeq; content: string };

/** world 的能力清单成员。 */
export type WorldActionKind = WorldAction["kind"];

/** world 一个回合的计划。 */
export type WorldPlan = {
  actions: WorldAction[];
};
