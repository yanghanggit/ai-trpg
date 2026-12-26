/**
 * 框架钉死的上限：这些数改了就是改玩法，不是配置。
 *
 * 两种上限，都是「写进工具契约的那个数」：每回合能结算多少（提示词说「本轮最多几次」、
 * 暂存期拒绝超额、落账期再复查一遍，三处必须同值），以及模型的容量（舞台锚点、
 * 一次执行记几条后果，schema 与运行时共用同一个值）。
 *
 * 回合额度（对话、动作类别、认知）统一由 `TURN_LIMITS` 给出；没有建局参数
 * 或环境变量能改这些数，可被调用点覆盖的默认轮数在 `default-rounds.ts`。
 */

import type { ActionClass } from "./types";

/** 一回合的额度上限（动作类别与认知）；`null` 表示不设上限。 */
export const TURN_LIMITS = {
  dialogue: 4,
  self: 1,
  wear: null,
  external: 1,
  position: 1,
  cognition: 8,
} as const satisfies Record<ActionClass | "cognition", number | null>;

/** 一轮 stage 最多向 world 发出的通知条数。 */
export const MAX_STAGE_NOTIFICATIONS_PER_TURN = 2;

/** 一轮 world 最多下发的通知条数；只读工具不计入。 */
export const MAX_WORLD_NOTIFICATIONS_PER_TURN = 3;

/** 一轮 stage 最多进行的锚点增删改条数：锚点变化是舞台级事实，一轮一改。 */
export const MAX_STAGE_ANCHOR_WRITES_PER_TURN = 1;

/** 一个舞台最多保留的可交互锚点数：舞台模型自身的容量，schema 与运行时共用。 */
export const MAX_STAGE_ANCHORS = 8;

/** 词缀 agent 一次执行最多记录几条可见后果。 */
export const MAX_AFFIX_WITNESSES = 2;
