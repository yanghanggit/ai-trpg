/**
 * 没有本地配额可推的默认轮数预算：调用点的 `maxRounds` 可以覆盖，不给就用这里的值。
 * 能从配额推出来的预算住在配额旁边（`agents/stage-turn/limits.ts`、
 * `agents/world-turn/limits.ts`），这里集中排便于横向对比。
 */

/** actor 一回合理由推理 loop 的默认轮数。 */
export const DEFAULT_ACTOR_MAX_ROUNDS = 4;

/** 外观推理 loop 的默认轮数：只有一个终止工具，留纠偏余量。 */
export const DEFAULT_APPEARANCE_MAX_ROUNDS = 3;

/** 情景条件推理 loop 的默认轮数：一段短事实，只有一次提交，留一次纠偏。 */
export const DEFAULT_CONDITION_MAX_ROUNDS = 2;

/** 掉落推理 loop 的默认轮数；只有一个终止工具，留一次纠偏。 */
export const DEFAULT_DROP_MAX_ROUNDS = 3;

/** 创作 loop（`story`）的默认轮数。 */
export const DEFAULT_STORY_MAX_ROUNDS = 10;

/** 回合推理的默认通讯重试次数：只作用于可重试的传输失败，就地重发同一请求、不占轮次。 */
export const DEFAULT_ERROR_RETRIES = 2;
