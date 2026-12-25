# 隐匿边界收口

隐匿相关收尾项；每条先确认取舍，再动手。

| 项 | 做什么 | 落点 |
| --- | --- | --- |
| A | 同回合动作顺序有语义：计划里逐条读 `actorRow.actor.concealed`，`[say, hide]` 与 `[hide, say]` 结果不同（后者会把 say 的自动现身吃掉）。先在[行动与记忆](../docs/actor-actions-memory.md)写明，再补一条 settle-plan 测试锁住 | `apps/server/src/game/settle-plan/plan.ts` |
| D | 私有事件 kind 名单在服务端与 web 各维护一份（`whisper/call/steal/hide`），靠注释约定同步。收成单一来源 | `kernel/message-audience.ts`、`web/features/events/eventPolicy.ts` |
| E | 客户端读得到 `concealed` 真值（`ViewerSheet`、舞台名单），遮蔽只在渲染层。确认是否接受；若收紧要在投影层按观看者剔除，且不能影响 admin 上帝视角 | `client-view/*`、`web/features/events/*` |
| F | `agents/appearance/record.ts:96` 自己判 `concealed` 跳过广播，与 `observations/write.ts` 的写入层守卫重复。把广播跳过收口到唯一一处，或补测试锁住两条路径 | `agents/appearance/record.ts`、`observations/write.ts` |
| G | 装备或状态效果若带来隐匿，目前没有来源与回收：`concealed` 是裸开关，换下那件装备或效果过期不会自动解除。要支持就先定来源与重算时机（`equip` / `unequip`、效果过期、死亡），再把换装纳入隐匿清单 | `actions/wear.ts`、`persistence/actors.ts`、`settle-plan/plan.ts` |

待定：

- E 是否属于「可接受的设计」而不动代码；若动，admin 与玩家端要不要两份投影。
- 是否把 F 与 A、D 合成一次提交，还是逐项独立提交。
- G 是先等内容需要（真的出现带隐匿的装备）再做，还是现在就把来源记在 actor 行上。
