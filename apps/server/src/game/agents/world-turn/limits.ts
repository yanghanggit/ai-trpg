/**
 * 一轮最多下发的通知条数（只读工具不计）：提示词、暂存期、落账期同值。
 * 条数不受轮数限制——一轮推理可发多个工具调用，轮数只限往返。
 */
export const MAX_WORLD_NOTIFICATIONS_PER_TURN = 3;

/** world 的轮数预算：通知上限 + 定位、提交各一次 + 一次纠偏。 */
export const DEFAULT_WORLD_MAX_ROUNDS = MAX_WORLD_NOTIFICATIONS_PER_TURN + 3;
