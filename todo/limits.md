# 上限与轮数预算梳理

- 预算里的「一次纠偏」与 `turn-loop` 的 `maxTerminalNudges = 2` 不同源：纠偏最多两次且各占一轮，决定是让预算从它推还是改注释。
- 清点散落的 `MAX_*`（`MAX_STATUS_EFFECT_APPEARANCE`、`MAX_BREAKS`、`MAX_DRAFTS`、`MAX_RUNTIME_TRACE_EVENTS`），把属于玩法口径的收拢，实现细节的留在原处。
- 重新审视 `DEFAULT_*_MAX_ROUNDS` 的推导方式：轮数只限往返，模型可以把多个工具调用放在同一回复里，按「每条动作各占一轮」加出来的预算是否过宽。
