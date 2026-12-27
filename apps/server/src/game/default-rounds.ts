/**
 * 默认轮数预算与重试次数：调用点的 `maxRounds` 可以覆盖，不给就用这里的值。
 * 有独立配额的常量随所属模块走（如 `agents/affixes/limits.ts`）。
 */

/** actor 一回合理由推理 loop 的默认轮数。 */
export const DEFAULT_ACTOR_MAX_ROUNDS = 4;

/** 词缀判定 loop 的默认轮数。 */
export const DEFAULT_AFFIX_MAX_ROUNDS = 3;

/** 外观推理 loop 的默认轮数：只有一个终止工具，留纠偏余量。 */
export const DEFAULT_APPEARANCE_MAX_ROUNDS = 3;

/** 情景条件推理 loop 的默认轮数：一段短事实，只有一次提交，留一次纠偏。 */
export const DEFAULT_CONDITION_MAX_ROUNDS = 2;

/** 掉落推理 loop 的默认轮数；只有一个终止工具，留一次纠偏。 */
export const DEFAULT_DROP_MAX_ROUNDS = 3;

/** 状态效果结算 loop 的默认轮数。 */
export const DEFAULT_EFFECT_SETTLEMENT_MAX_ROUNDS = 3;

/** 创作 loop（`story`）的默认轮数。 */
export const DEFAULT_STORY_MAX_ROUNDS = 10;

/** 舞台推理 loop 的默认轮数：最坏情况环境、锚点、通道、通知、收尾各占一轮，留一次纠偏。 */
export const DEFAULT_STAGE_MAX_ROUNDS = 6;

/** world 推理 loop 的默认轮数：最坏情况定位、通知、收尾各占一轮，留一次纠偏。 */
export const DEFAULT_WORLD_MAX_ROUNDS = 4;

/** 回合推理的默认通讯重试次数：只作用于可重试的传输失败，就地重发同一请求、不占轮次。 */
export const DEFAULT_ERROR_RETRIES = 2;
