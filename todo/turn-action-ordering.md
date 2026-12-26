# 回合动作规范排序（实现）

设计已写入[动作分类与回合顺序](../docs/action-classes.md)：对话段 + 动作段，动作段内自身、换装、对外、位置四类互斥；`drop` 归事件动作，不进计划。按它改代码、提示词与测试。

待定：`finish_turn` 是否取消「没调用也落账最后一次快照」的兜底；空计划是自动补 `wait` 还是仍要显式压入 `wait`（e2e 中隐匿的薇拉只调查询工具就 `finish_turn`，被 `plan_failed`「本轮没有产生有效行动计划」拒绝）。

## 改动清单

- `actions/`：按 `ActionKind` 穷尽的类别表（对话段；动作段自身 / 换装 / 对外 / 位置），驱动解析、排序与名额校验，替换 `settle-plan/normalize.ts` 的 `normalizeActorPlan`；新增动作漏归类编译不过。
- 排序只在进入 `resolvePlan` 前做一次稳定分区（对话段在前、动作段在后，段内保持提交顺序）：合并 `agents/actor-turn/turn.ts`、`player/turn.ts`、`settle-plan/plan.ts` 三处现有 normalize；`resolvePlan` 的舞台 / 装备模拟与 `settlePlan` 逐条读 `actor.concealed` 共用这份已排序计划。
- 名额：对话条数上限保留；动作段只取四类之一，同时含两类整份拒绝；换装类可多条穿脱，自身 / 对外 / 位置每类一条；`wait` 归位置类。同步 `plan-session.ts`、`settle-plan/plan.ts`、任务提示词与行动清单里的额度表述。
- 记忆：行动事实按执行顺序写；提交顺序与执行顺序不同时在回合结果里写明实际顺序；排序规则不进任务提示词逐条枚举。
- 测试与文档：补排序 / 名额 / `wait` / 隐匿组合（如 `say`+`hide`、`hide`+`say`）测试；更新[行动与记忆](../docs/actor-actions-memory.md)与提示词断言。
