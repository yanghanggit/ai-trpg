# 上限与轮数预算梳理

- 定一条归属规则并写进 `game/default-rounds.ts` 注释与 `docs/`：哪些默认值随配额住在 `agents/*/limits.ts`，哪些集中在 `default-rounds.ts`。
- `MAX_STAGE_NOTIFICATIONS_PER_TURN = 2`、`MAX_WORLD_NOTIFICATIONS_PER_TURN = 3` 补一句取舍依据（为什么是 2/3），别只留数字。
- `effect-settlement/run.ts` 与 `affixes/run.ts` 的硬编码 `maxRounds: 3` 提到 `default-rounds.ts`（或注明为何留在原地）。
- 核对 `default-rounds.ts` 里各条「留一次纠偏」的注释与实际工具表：终止工具个数与所需轮数是否还对得上。
- `MAX_STAGE_ANCHORS`（`stage-turn/anchors.ts`）被 `world-definition/schema.ts` 跨层引用，挪进 `stage-turn/limits.ts` 或说明为什么留在锚点实现里。
- 清点散落的 `MAX_*`（`MAX_STATUS_EFFECT_APPEARANCE`、`MAX_BREAKS`、`MAX_DRAFTS`、`MAX_RUNTIME_TRACE_EVENTS`），把属于玩法口径的收拢，实现细节的留在原处。
- `stage-turn` / `world-turn` 的「最多 N 条 world 通知」文案在提示词、暂存期、落账期各写一遍，抽成同一个渲染函数，改值不会再漏文案。
- `TURN_LIMITS` 的每个键核对提示词、暂存期、落账期三处同源，尤其 `cognition` 与 `wear: null`。
- `test/world.test.ts` 里 `DEFAULT_STAGE_MAX_ROUNDS >= MAX_STAGE_NOTIFICATIONS_PER_TURN + 5` 改成精确断言或校验拆项，避免 +5 被改小还通过。
