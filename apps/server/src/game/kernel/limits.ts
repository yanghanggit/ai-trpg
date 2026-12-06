/**
 * 框架钉死的上限：这些数改了就是改玩法，不是配置。
 *
 * 两种上限，都是「写进工具契约的那个数」：每回合能结算多少（提示词说「本轮最多几次」、
 * 暂存期拒绝超额、落账期再复查一遍，三处必须同值），以及模型的容量（舞台锚点、
 * 一次执行记几条后果，schema 与运行时共用同一个值）。
 *
 * 没有建局参数或环境变量能改它们；可被调用点覆盖的默认轮数在 `default-rounds.ts`。
 */

/**
 * 一轮最多提交的**非对话**动作条数。
 *
 * 收紧为 1：一个回合只结算一个非对话动作，机制最简单也最难被绕过；对话动作不占这个名额，
 * 另有 `MAX_DIALOGUE_ACTIONS_PER_TURN`，所以「走过去 + 说一句」是一个回合。
 */
export const MAX_NON_DIALOGUE_ACTIONS_PER_TURN = 1;

/**
 * 一轮最多提交的对话动作条数：`say` / `whisper` / `announce` / `call` 合计。
 *
 * 放开是因为一次交谈本来就是好几句，拆成多个回合会让「说一句就走」变成两格时钟。
 * 上限同时是成本闸门：每一句都要按听者写事件与记忆，玩家入口还要审一次。
 */
export const MAX_DIALOGUE_ACTIONS_PER_TURN = 4;

/**
 * 一轮最多提交的认知条数：改名、路线与寻路失败合计。
 *
 * 认知不占行动名额，但每条都要解析一次签名或一段路，并各写一行记忆；
 * 世界多大都不能变成一次回合的输入规模。
 */
export const MAX_COGNITION_PER_TURN = 8;

/** 一轮 stage 最多向 world 发出的通知条数。 */
export const MAX_STAGE_NOTIFICATIONS_PER_TURN = 2;

/** 一轮 world 最多下发的通知条数；只读工具不计入。 */
export const MAX_WORLD_NOTIFICATIONS_PER_TURN = 3;

/** 一轮 stage 最多进行的锚点增删改条数：锚点变化是舞台级事实，一轮一改。 */
export const MAX_STAGE_ANCHOR_WRITES_PER_TURN = 1;

/** 一轮 stage 最多施予的状态效果条数：按同场人数取量级，不是调参项。 */
export const MAX_STAGE_EFFECT_WRITES_PER_TURN = 3;

/** 一个舞台最多保留的可交互锚点数：舞台模型自身的容量，schema 与运行时共用。 */
export const MAX_STAGE_ANCHORS = 8;

/** 词缀 agent 一次执行最多记录几条可见后果。 */
export const MAX_AFFIX_WITNESSES = 2;
