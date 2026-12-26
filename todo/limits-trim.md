# 上限常量的取舍

针对 `apps/server/src/game/kernel/limits.ts` 里五个常量，待确认后再动手。

待确认：

- 只删 `MAX_AFFIX_WITNESSES`，保留两个通知额度与 `MAX_STAGE_ANCHORS`？（理由：通知额度是玩法数字，且 `default-rounds.ts` 与 `world.test.ts` 由它派生；`MAX_STAGE_ANCHORS` 是舞台模型容量，schema 与运行时共用）
- `MAX_STAGE_ANCHOR_WRITES_PER_TURN` 内联成 `1`（对齐 `open_passage` 的写法），还是保持导出常量？

要做的：

- 删 `MAX_AFFIX_WITNESSES`，两处消费一起改：`agents/affixes/run.ts` 的校验改为内联数或随轮数走，`agents/affixes/tools.ts` 的工具描述去掉「最多 N 条」。
- 删掉后补一句软约束进 `buildAffixPrompt`（「通常一两条即可」）——`maxRounds: 3` 里 `submitAffix` 要占一轮，模型写满 3 条见证就永远提交不了，整次判定落到 `failed`。
- `MAX_STAGE_ANCHOR_WRITES_PER_TURN` 内联后，同步 `agents/stage-turn/plan-session.ts`、`agents/stage-turn/arbitrate.ts`、`test/stage-world-plan.test.ts` 的 import 与消息。
- 可选：砍掉 `agents/stage-turn/arbitrate.ts` 与 `agents/world-turn/arbitrate.ts` 里那两处同源复查（plan-session 已按上限拒绝，落账期不可达）。
- 改完同步 `limits.ts` 头部注释（两种上限的第二种只剩锚点容量）与 `default-rounds.ts` 里「与 limits.ts 是一对」的措辞。
