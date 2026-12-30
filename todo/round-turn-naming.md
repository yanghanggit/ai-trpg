# 行动轮与回合顺位正名

目标：按设计意图把当前 `action-order` 体系拆成两个概念——容器是**行动轮**（`round`），快照是**回合顺位**（`turn-order`）；同批清理连带命名。

原则：每一步自成一批，可单独提交并停下查看。停下时 `pnpm lint` 与 `pnpm -C apps/server test:run` 应通过；涉及契约的步骤先 `pnpm gen:api`，涉及表结构的步骤更新基线并重灌测试库。

## 正名表

| 现名 | 正名 | 标识符 |
| --- | --- | --- |
| `action-order` / 行动顺位（容器） | 行动轮 | `round` / `RoundState`；表 `rounds`、端点 `/rounds` |
| 快照（现挂在行动顺位下） | 回合顺位 | `turn-order` / `TurnOrderSnapshot` |
| `action_order_turns` / 回合账 | 回合账 | `round_turns` |
| `pass` / 空回合 | 空回合 | `empty`（作业名 `turn.empty`） |
| 轮读出的 `stages` | 舞台回合数 | `stageTurns` |
| 轮读出的 `worldPending` | world 回合待落 | `worldTurnPending` |
| 轮读出上的 `clock` | 局的时刻 | `gameClock` |
| `ActionOrderControl` | 控制者 | `TurnControl` |
| world 占位 / world 收尾 / 收轮 | 世界回合 / world 占位回合 / 收轮 | — |
| 「轮次」/ `round`（agent loop） | 迭代 | `iteration` |
| 动作分类与回合顺序（文档标题） | 动作分类与回合内顺序 | — |

## 分步计划

| 步骤 | 做什么 | 停下时看什么 |
| --- | --- | --- |
| 1 | 空回合正名：`pass` → `empty` | 作业名 `turn.empty`、路由 `/turns/empty`、账行 kind `empty` |
| 2 | 读出字段与控制者类型正名 | 契约字段 `gameClock` / `stageTurns` / `worldTurnPending`、类型 `TurnControl` |
| 3 | 容器与快照主改名 | 表 `rounds` / `round_turns`、路由 `/rounds`、H1「行动轮」、全仓文档引用 |
| 4 | 收回「轮」：agent loop 的 `轮次` / `round` → 迭代 / `iteration` | 文档与界面里的「轮」只指行动轮 |
| 5 | 收尾验证与删 TODO | 重灌、lint、服务端测试、术语检查全绿，删本文件与索引行 |

### 第 1 步：空回合正名

- 作业定义与队列名 `turn.pass` → `turn.empty`；路由 `/games/:game/turns/pass` → `/turns/empty`，请求 schema、错误文案同批改。
- 账行 `ActionOrderTurnKind` 的 `pass` → `empty`；`recordPass*` / `passTurn` / `runPass` / 步骤 kind `pass` 统一到空回合口径。
- web 的 `useTurnPlay`、`advance.ts`、mock 与测试，CLI 的 `tick`，文档 `game-jobs.md`、`turn-flow.md`、`action-order.md`、`stage.md` 等。
- 停下可看：空回合只叫 `empty` / 空回合，`wait` 仍是活人主动跳过。

### 第 2 步：读出字段与控制者类型正名

- 契约与读出：轮上的 `clock` → `gameClock`、`stages` → `stageTurns`、`worldPending` → `worldTurnPending`；kernel、schema、read、restore、mock、web/admin 投影与测试同批改。
- `ActionOrderControl` → `TurnControl`，概念仍是控制者（agent / player），不依赖“顺位”。
- 术语表／文档中顺带把「时刻归局」的字段口径写清楚。
- 停下可看：`pnpm gen:api` 后契约 diff 只含这三个字段与类型改名。

### 第 3 步：容器与快照主改名

- 概念与文档：`docs/terminology.md` 时间层次改为 行动轮 ⊃ 回合 ⊃ 迭代；新增「行动轮」「回合顺位」「迭代」；废弃表删掉「行动轮」，把「行动顺位」「轮次」列入废弃说法；`docs/action-order.md` 改名 `docs/round.md`（H1「行动轮」），更新 `docs/README.md` 索引与全仓交叉引用；`docs/action-classes.md` 标题改为「动作分类与回合内顺序」。
- 文档里的「这一遍」统一到行动轮口径；「收轮」保留为行动轮完成的动词，不再与「收尾」混用，尸体仍叫「尸体收尾」；world 占位／收尾统一为世界回合／world 占位回合。
- 数据与服务端：表 `action_orders` → `rounds`、`action_order_turns` → `round_turns`、`corpse_tasks.trigger_order_id` → `trigger_round_id`；基线、`maintenance.ts` 表清单、restore 的 `action-orders.json` part key 同批改。
- 代码与契约：`game/kernel/action-order.ts`、`game/action-order/`、`game-ops/`、`persistence/action-orders.ts`、路由 schema 与 `/games/:game/action-orders` 系列改为 `/rounds`；类型 `ActionOrder*` 拆为 `Round*` 与 `TurnOrder*`；`pnpm gen:api`。
- 客户端与入口：web `features/action-order/` → `features/round/` 及相关组件/hook/测试；admin `orderReadings` / `GamePanels`；CLI 的 `action-order` 命令与 `tick`；全部 mock、fixture、断言。
- 停下可看：`action-order` / `action_order` / `ActionOrder` 在仓内归零；表、端点、H1 与正名一致。

### 第 4 步：收回「轮」

- agent loop：`round` / `maxRounds` / `onRound` / `AgentLoopRoundContext` → `iteration` / `maxIterations` / `onIteration` / `AgentLoopIterationContext`。
- 作业进度与 UI 文案「第 2/4 轮」→「第 2/4 次推理」（不用「步」，避免与作业进度 `progress.step` 撞词）；trace 标题与文件名同批改。
- 文档 `terminology.md`、`llm.md`、`background-jobs.md`、`game-jobs.md`、`stage.md` 中的旧「轮次/本轮」口径清理；相关测试与 mocks。
- 停下可看：`rg "轮次|maxRounds|onRound"` 只剩自然语言里明确指行动轮的用法，模型循环统一叫迭代。

### 第 5 步：收尾验证

- `pnpm db:reset --yes` 后 `pnpm db:seed`。
- `pnpm lint`。
- `pnpm -C apps/server test:run`。
- `node .pi/skills/engine-terms/scripts/check-terms.mjs`，处理旧词残留。
- 删掉本文件并把 `todo/README.md` 的索引行去掉。
