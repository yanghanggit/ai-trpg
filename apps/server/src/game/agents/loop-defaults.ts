/**
 * agent loop 的默认迭代次数、纠偏与通讯重试：调用点可覆盖，不给就用这里的值。
 */

/** 模型未调用终止工具就停时的纠偏次数上限；每次纠偏占一次迭代。 */
export const DEFAULT_MAX_TERMINAL_NUDGES = 2;

/** actor 一回合推理 loop 的默认迭代次数：多留一次细节查询的余量。 */
export const DEFAULT_ACTOR_MAX_ITERATIONS = 5;

/** 词缀判定 loop：一次提交，加纠偏上限。 */
export const DEFAULT_AFFIX_MAX_ITERATIONS = 1 + DEFAULT_MAX_TERMINAL_NUDGES;

/** 外观推理 loop：一次提交，加纠偏上限。 */
export const DEFAULT_APPEARANCE_MAX_ITERATIONS = 1 + DEFAULT_MAX_TERMINAL_NUDGES;

/** 情景条件推理 loop：一次提交，加纠偏上限。 */
export const DEFAULT_CONDITION_MAX_ITERATIONS = 1 + DEFAULT_MAX_TERMINAL_NUDGES;

/** 死亡计划 loop：一次提交，加纠偏上限。 */
export const DEFAULT_DEATH_MAX_ITERATIONS = 1 + DEFAULT_MAX_TERMINAL_NUDGES;

/** 状态效果结算 loop：一次提交，加纠偏上限。 */
export const DEFAULT_STATUS_EFFECT_SETTLEMENT_MAX_ITERATIONS = 1 + DEFAULT_MAX_TERMINAL_NUDGES;

/** 创作 loop（`recap`）的默认迭代次数。 */
export const DEFAULT_RECAP_MAX_ITERATIONS = 10;

/** 舞台推理 loop：最坏情况环境、区域、通路、通道、通知与终结各占一次迭代，加纠偏上限。 */
export const DEFAULT_STAGE_MAX_ITERATIONS = 6 + DEFAULT_MAX_TERMINAL_NUDGES;

/** world 推理 loop：最坏情况定位、通知与终结各占一次迭代，加纠偏上限。 */
export const DEFAULT_WORLD_MAX_ITERATIONS = 3 + DEFAULT_MAX_TERMINAL_NUDGES;

/** 回合推理的默认通讯重试次数：只作用于可重试的传输失败，就地重发同一请求、不占迭代。 */
export const DEFAULT_ERROR_RETRIES = 2;
