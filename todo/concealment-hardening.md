# 隐匿边界收口

| 项 | 做什么 | 落点 |
| --- | --- | --- |
| A | 同回合动作顺序有语义：计划里逐条读 `actorRow.actor.concealed`，`[say, hide]` 与 `[hide, say]` 结果不同（后者会把 say 的自动现身吃掉）。先在[行动与记忆](../docs/actor-actions-memory.md)写明，再补一条 settle-plan 测试锁住 | `apps/server/src/game/settle-plan/plan.ts` |
| D | 私有事件 kind 名单在服务端与 web 各维护一份（`whisper/call/steal/hide`），靠注释约定同步。收成单一来源 | `kernel/message-audience.ts`、`web/features/events/eventPolicy.ts` |

待定：两项合成一次提交，还是逐项独立提交。
