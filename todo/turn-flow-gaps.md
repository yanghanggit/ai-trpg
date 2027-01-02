# 回合流水的缺口

来自 plan → 落账 → 落账之后复盘时发现的两条行为项，先定策略再做。

| # | 做什么 | 位置 | 触发 |
| --- | --- | --- | --- |
| 1 | `turn_plans` 加过期清扫（或 `snapshot` 时顺带清）：真实回合在两个事务之间崩溃会留孤儿 `ready` 行，现无 TTL 与清扫入口 | `db/schema.ts:804`、`game/persistence/plans.ts` | 有崩溃残留前 |
| 2 | 真实回合的落账读回表内 `plan`（或在 `consumeTurnPlanInTx` 比对表内 plan 与传入 plan 摘要）；去掉或断言 `applyActorPlan` 里第二次 `canonicalizeActorPlan` 的幂等 | `actor-plan/index.ts:42`、`game/persistence/plans.ts:131`、四个真实回合入口 | 现在（先定策略） |

待定：

- 1 的策略：TTL 清扫放哪（计划作业、启动时、还是 `snapshot` 前置清理）与多久算过期。
- 2 的策略：真实回合读回表内 plan（多一次读，唯一真相）／只在消费时校验摘要／保持现状并把二次定型写成断言。
- 被拒记忆沿用旧回合时刻这一点，是否在 `docs/actor-actions-memory.md` 点明（现在只说「每条事实盖上落账时的回合时刻」）。
