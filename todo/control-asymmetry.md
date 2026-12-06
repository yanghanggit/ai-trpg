# 两种控制者的不对称（待定）

玩家接手与引擎跑循环共用一份结算（`settle-plan/`），但**入口**不同，出去看就有几处不对称。
本页只记还没定的事；已定的口径在 [Actor 行动与记忆](../docs/actor-actions-memory.md)、
[玩家对话审核](../docs/dialogue-audit.md)、[行动顺位](../docs/action-order.md)、
[已定的取舍](decisions.md)。

## 1. 玩家入口绕过 `parse*`，两侧参数校验不同源

`playerSay` / `playerWhisper` / `playerAnnounce` 直接拼动作对象，只有 `playerCall` 走 `parseCall`。
空 `message`、空白 `message` 由 HTTP/CLI 的 schema 挡，模型侧则由各自的 `parse*` 挡；同一份动作，
两个入口的拒绝点不在同一层。

- 触发：再往这几个动作上加参数（例如语气、称呼）时，会立刻出现“工具里有、玩家入口忘了”的分叉。
- 方向：`player*` 一律走 `parse*`，schema 只做形状校验。
- 相关：`apps/server/src/game/player/actions.ts`、`game/player/request.ts`。

## 2. 同样的“没成”，扣 turn 不同

结算层只有一条规则（落账了才推时钟），差别在编排层：

- NPC：计划被拒 → 结算层什么都不扣，但调度器补 `/turns/pass`，于是**这一遍照样吃掉一格**；
- 玩家：请求先入队（202），拒绝发生在作业里——作业失败、时钟不动，**不消耗**，客户端重试就是再入队一次。
  请求本身自相矛盾的那类（形状或组合错）在入队前就退回 400，不产生作业。

这是 [已定的取舍](decisions.md)「重试归客户端」的推论，不是 bug；记在这里是因为它会让
“NPC 卡在同一个错误上”表现为**每一遍少一格**，读账时容易误判成“这人走过但没动作”。

- 方向：确认语义即可；若要收敛，就让玩家侧也记 pass，或让 NPC 侧拒绝时不补 pass（会卡队首）。
- 相关：`cli/agent-game/commands/tick.ts`、`cli/agent-api/commands/tick.ts`、`game/action-order/turns.ts`。
