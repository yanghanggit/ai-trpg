# 三实体 plan 语义对齐

来自全局审阅（见 `docs/turn-flow.md` / `kernel/plan.ts` 与三个 `plan-session.ts`）。

## 先定口径

- `plan_failed` 只由 stage 写，actor / world 的「没有有效计划」都归 `action_rejected`：决定是给 actor / world 补 `plan_failed`，还是保持现状、从 `client-view/log.ts` 的 `ACTOR_LOG_KINDS` 删掉用不到的 `planFailed`。
- actor 落账被拒时 `TurnResult.plan` 该是什么：现在 `actor-turn/turn.ts` 回退成 `applied.plan ?? plan`（本地合成的 wait），导致 `cli/agent-game/commands/tick.ts` 的「没有有效计划」分支对 actor 不可达；二选一后改代码与文案并补测试。
- trace 的 `plan` 事件落点要不要统一：stage / world 在进事务前发（被拒也留 plan），actor 在事务提交后发（含兜底 wait）；统一时序，或把这条差异写进 `trace.ts` 的 schema 注释。

## 动手

- stage 的 `finish()` 补收尾守卫：`finish` 后禁止再写与重复 `finish`（抛「计划已收尾」），与 actor / world 同形；在 `stage-world-plan.test.ts` 补一条。
- `docs/stage.md` 的「经终结工具冻结后」改成与实现一致：写入即生效，终结工具只表示本轮到此；忘了终结仍落最后一次写入（空计划仍要靠终结产生）。
- 清理行动顺位残留的「计划」叫法，统一为快照 / 顺位（避免与回合 plan 撞词）：`db/schema.ts`、`routes/schemas/action-order.ts`、`persistence/action-orders.ts`、`game-ops/action-order.ts`、`cli/agent-game/commands/turn.ts` 注释。
- 在 `docs/turn-flow.md` 补一张三实体 plan 对照：plan 类型、未收尾、空计划、落账被拒各意味着什么（各一行，不复述代码注释）。
