# 三实体 plan 语义对齐

- `plan_failed` 只由 stage 写，actor / world 的「没有有效计划」都归 `action_rejected`：决定是给 actor / world 补 `plan_failed`，还是保持现状、从 `client-view/log.ts` 的 `ACTOR_LOG_KINDS` 删掉用不到的 `planFailed`。
- actor 落账被拒时 `TurnResult.plan` 该是什么：现在 `actor-turn/turn.ts` 回退成 `applied.plan ?? plan`（本地合成的 wait），导致 `cli/agent-game/commands/tick.ts` 的「没有有效计划」分支对 actor 不可达；二选一后改代码与文案并补测试。
