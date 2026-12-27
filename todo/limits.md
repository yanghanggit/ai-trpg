# 上限与轮数预算梳理

- `effect-settlement/run.ts` 与 `affixes/run.ts` 的硬编码 `maxRounds: 3` 提到 `default-rounds.ts`（或注明为何留在原地）。
- 核对 `default-rounds.ts` 里各条「留一次纠偏」的注释与实际工具表：终止工具个数与所需轮数是否还对得上。
- 预算里的「一次纠偏」与 `turn-loop` 的 `maxTerminalNudges = 2` 不同源：纠偏最多两次且各占一轮，决定是让预算从它推还是改注释。
- `MAX_STAGE_ANCHORS`（`stage-turn/anchors.ts`）被 `world-definition/schema.ts` 跨层引用，挪到归属更合适的常量模块或说明为什么留在锚点实现里。
- 清点散落的 `MAX_*`（`MAX_STATUS_EFFECT_APPEARANCE`、`MAX_BREAKS`、`MAX_DRAFTS`、`MAX_RUNTIME_TRACE_EVENTS`），把属于玩法口径的收拢，实现细节的留在原处。
- `TURN_LIMITS` 的每个键核对提示词、暂存期、落账期三处同源，尤其 `cognition` 与 `wear: null`。
- 重新审视 `DEFAULT_*_MAX_ROUNDS` 的推导方式：轮数只限往返，模型可以把多个工具调用放在同一回复里，按「每条动作各占一轮」加出来的预算是否过宽。
