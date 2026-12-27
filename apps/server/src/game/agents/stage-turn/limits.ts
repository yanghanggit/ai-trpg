/**
 * 一轮最多向 world 发出的通知条数：提示词、暂存期、落账期同值。
 * 条数不受轮数限制——一轮推理可发多个工具调用，轮数只限往返。
 */
export const MAX_STAGE_NOTIFICATIONS_PER_TURN = 2;

/** 舞台的轮数预算：通知上限 + 环境、锚点、通道、收尾各占一轮 + 一次纠偏。 */
export const DEFAULT_STAGE_MAX_ROUNDS = MAX_STAGE_NOTIFICATIONS_PER_TURN + 5;
