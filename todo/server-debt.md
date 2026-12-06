# 服务器遗留

都有明确的触发条件，不到条件就不动。改之前先读 [已定的取舍](decisions.md)。

## 1. 作业归档与清理（策略未定）

现状：作业行一直留着，删局**不会**级联清它们（作业没有外键，局 id 在 payload 里）。所以删局之后这些行就是孤儿：读作业会因局不存在回 404，但行还在。

已给的工具：`pnpm --filter @ai-trpg/server jobs:prune` 只报告孤儿，加 `--apply` 才删。它只碰「payload 带 `gameId` 且那一局已不存在」的行。

- 触发：作业表开始碍事（排查时噪音大、或行数影响查询）时，先定策略再谈实现：按终态时间归档、按局级联、还是保留最近 N 天。
- 不要偷偷改成「删局级联」：那等于在没有策略的情况下做了不可逆决定。

## 2. 执行中取消的边界（是设计，不是缺陷）

取消只在**落账开始之前**生效。进了写事务之后这一回合必须跑完，取消请求被忽略、作业以 `succeeded` 收尾；结算后的增量推理（外观、掉落）也不打断。

- 想改成更早中断也行，但要先回答「半份世界怎么办」——当前答案是「宁可不落账也不留半份」，所以窗口只开到落账前。
- 相关：`docs/turn-jobs.md`、`docs/background-jobs.md`。

## 3. worker 的取消轮询是每个作业每秒一次查询

`concurrency=2` 时无感。扩并发之前改成一次批量查（所有 running 作业的 `cancel_requested`）。

## 4. 玩家请求的 `action` 别名

一个回合现在是 `actions` 有序列表（一个非对话动作 + 若干句对话）；`action` 是单条写法的别名，留着是因为 web / admin 还在发它。两边改用 `actions` 之后按删除测试收掉。

并存期间只有一条纪律：**读请求的动作一律走 `turnActions`，不直接看 `action`**。校验、落账、服务选择与作业 payload 还原都已经走它，所以规则只写一遍；风险在新增的读取点绕过去——漏一次的表现是列表写法悄悄变成空计划（漏过一次：作业 payload 逐字段抄时丢了 `actions`）。

## 5. 队列层的其它遗留

- `jobs` 用 `turn:<gameId>` 字符串当分组键（`serialization_key`）。多业务共用作业表时，应该落一个正式的 `game_id` / scope 列。
- `max_attempts` 对回合作业固定 1：落账不幂等，整回合不自动重试，重试归客户端。别看到失败就加自动重试。

## 6. 多签名（伪装 / 变身）落地前的三条约束

`actor_signatures` 支持多签名，但 `switchCurrentSignature` 至今没有调用方，运行时每个 actor 恒有一条签名。任何动作真正开始切换 / 新建签名时，先守住这三条，否则会和外观快照打架：

- **每个签名恒有一条当前外观行。** 状态投影按当前签名 inner join 外观行；新签名没有外观行，actor 会直接从投影里消失并报 `actor 缺少签名`。开签名必须同时写外观行（或复用该签名已有的历史行）。
- **切回旧签名时按需重算。** `worn` 与 `conditions` 是 actor 级的，签名下的外观是上次渲染的快照；在别的签名期间换过装，切回来就是旧样子。切换后跑一次外观渲染即可：输入没变命中当前行（零成本），变了才重算。
- **写入要校验签名。** `recordAppearance` 自己解析「当前签名」；切换与落账并发时，行可能写到新签名下却带着旧 `form` 算出的 key。届时把签名 id 显式传进写入、并要求它仍是当前签名，不一致就重读重算。

→ 参见：[外观](../docs/appearance.md)

## 改 schema 的方式

仓库只有一份基线迁移 `apps/server/drizzle/0000_baseline.sql`，开发期不留迁移历史：

1. 改 `apps/server/src/db/schema.ts`；
2. 删掉 `apps/server/drizzle/` 整个目录，再 `pnpm --filter @ai-trpg/server db:generate --name baseline`（只留一份基线；增量留在表里，不留在迁移历史里）；
3. 两个库都重置：`drop schema public cascade; drop schema drizzle cascade; create schema public;`；
4. `pnpm db:migrate`（dev 与 test 各一次，test 用 `DATABASE_URL=$TEST_DATABASE_URL` 的形式），再 `pnpm db:demo`；
5. 跑一遍 `pnpm --filter @ai-trpg/server test`，确认新建的库能独立跑起来。
