# 两种控制者的不对称（待定）

玩家接手与引擎跑循环共用一份结算（`settle-plan/`），但**入口**不同，出去看就有几处不对称。
本页只记还没定的事；已定的口径在 [Actor 行动与记忆](../docs/actor-actions-memory.md)、
[玩家对话审核](../docs/dialogue-audit.md)、[行动顺位](../docs/action-order.md)、
[已定的取舍](decisions.md)。

## 1. 纯认知的回合语义两侧不对称

`recognize_identity` / `recall_route` 不占动作名额，但：

- NPC：与那一个动作装在**同一份 plan** 里，一次回合办完，不额外扣 turn；
- 玩家：`applyPlayerCognitionOnState` 是**独立回合**（时钟 +1、账上一行），没法与动作同回合。

同一句“不占行动”，落到两种控制者身上一个是免费、一个是整整一格。

- 触发：玩家开始抱怨“改个称呼也烧一回合”，或 NPC 记忆因此比玩家密。
- 方向：玩家入口允许 `{ action, identities?, routes? }` 一起提交；或反过来禁止 NPC 捆绑提交。
- 相关：`apps/server/src/game/player/turn.ts`、`settle-plan/plan.ts`、`agents/actor-turn/plan-session.ts`。

## 2. 玩家入口绕过 `parse*`，两侧参数校验不同源

`playerSay` / `playerWhisper` / `playerAnnounce` 直接拼动作对象，只有 `playerCall` 走 `parseCall`。
空 `message`、空白 `message` 由 HTTP/CLI 的 schema 挡，模型侧则由各自的 `parse*` 挡；同一份动作，
两个入口的拒绝点不在同一层。

- 触发：再往这几个动作上加参数（例如语气、称呼）时，会立刻出现“工具里有、玩家入口忘了”的分叉。
- 方向：`player*` 一律走 `parse*`，schema 只做形状校验。
- 相关：`apps/server/src/game/player/actions.ts`、`game-ops/player-action.ts`。

## 3. 同样的“没成”，扣 turn 不同

结算层只有一条规则（落账了才推时钟），差别在编排层：

- NPC：计划被拒 → 结算层什么都不扣，但调度器补 `/turns/pass`，于是**这一遍照样吃掉一格**；
- 玩家：请求直接 4xx，**不消耗**，原地重试。

这是 [已定的取舍](decisions.md)「重试归客户端」的推论，不是 bug；记在这里是因为它会让
“NPC 卡在同一个错误上”表现为**每一遍少一格**，读账时容易误判成“这人走过但没动作”。

- 方向：确认语义即可；若要收敛，就让玩家侧也记 pass，或让 NPC 侧拒绝时不补 pass（会卡队首）。
- 相关：`cli/agent-game/commands/tick.ts`、`cli/agent-api/commands/tick.ts`、`game/action-order/turns.ts`。
