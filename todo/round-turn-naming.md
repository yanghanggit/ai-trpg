# 行动轮与回合顺位正名

目标：按设计意图把当前 `action-order` 体系拆成两个概念——容器是**行动轮**（`round`），快照是**回合顺位**（`turn-order`）；同批清理连带命名。

## 待确认

- 主名采用「行动轮 / `round`」与「回合顺位 / `turn-order`」，还是只做其中一部分。
- 是否把 agent loop 的「轮次」/`round` 一并正名为「迭代 / `iteration`」，把「轮」还给行动轮。
- 字段级清理是否一起做：`strategy` → `layout`、`pass` → `empty`、`stages` → `stageTurns`、`worldPending` → `worldTurnPending`、轮读出上的 `clock` → `gameClock`、`ActionOrderControl` → `TurnControl`。
- 表名与端点名：`rounds` / `round_turns` / `/rounds`，还是保留部分旧表名只改概念文档。

## 正名表

| 现名 | 正名 | 标识符 |
| --- | --- | --- |
| `action-order` / 行动顺位（容器） | 行动轮 | `round` / `RoundState` |
| 快照（现挂在行动顺位下） | 回合顺位 | `turn-order` / `TurnOrderSnapshot` |
| `action_order_turns` / 回合账 | 回合账 | `round_turns`（或 `turn_ledger`） |
| `strategy` | 布局 | `layout`（`line` / `lanes` 不变） |
| `pass` / 空回合 | 空回合 | `empty`（作业名 `turn.empty`） |
| 轮读出的 `stages` | 舞台回合数 | `stageTurns` |
| world 占位 / world 收尾 / 收轮 | 世界回合 / world 占位回合 / 收轮 | `worldTurnPending` |
| 「轮次」/ `round`（agent loop） | 迭代 | `iteration` |
| 动作分类与回合顺序（文档标题） | 动作分类与回合内顺序 | — |

## 待做

### 1. 先定术语

- 更新 `docs/terminology.md`：时间层次改为 行动轮 ⊃ 回合 ⊃ 迭代；新增「行动轮」「回合顺位」「迭代」；从废弃表删掉「行动轮」，把「行动顺位」「轮次」列入废弃说法并写正名。
- 明确区分：顺位是快照，轮是容器，回合账是轮下的只追加记录；「收轮」是轮完成，不再和「尸体收尾」共用「收尾」。
- `docs/action-classes.md` 标题改为「动作分类与回合内顺序」，正文里的「回合顺序」同批改掉，避免与回合顺位相撞。

### 2. 服务端与数据

- `game/kernel/action-order.ts` 拆成正名文件：轮状态与快照/回合顺位类型；`game/action-order/`、`game-ops/action-order.ts`、`persistence/action-orders.ts` 与路由 schema 同批改名。
- 表与列：`action_orders` → `rounds`，`action_order_turns` → `round_turns`，`corpse_tasks.trigger_order_id` → `trigger_round_id`；更新基线 schema、migration、`maintenance.ts` 表清单、restore 的 `action-orders.json` part key。
- 路由与契约：`/games/:game/action-orders` 系列改为 `/rounds`，tag、schema id、错误文案一起改；`pnpm gen:api` 重生成客户端契约。
- 作业与账：`turn.pass` → `turn.empty`，`runPass` / `recordPass*` 等入口随正名统一；`ActionOrderTurnKind` 的 `pass` 改为 `empty`。
- 控制者类型与读出字段：`ActionOrderControl` → `TurnControl`；轮读出上的 `clock` 若确认同步改 `gameClock`，`stages` 改 `stageTurns`，`worldPending` 改 `worldTurnPending`。

### 3. 客户端、CLI 与测试

- web：`features/action-order/` → `features/round/`，`useActionOrder`、`orderProjection`、`OrderProjectionDialog`、`useTurnPlay`、`advance.ts` 与相关测试同批改。
- admin：`orderReadings`、`GamePanels` 与相关测试同批改。
- CLI：`agent-game` / `agent-api` 的 `action-order` 命令与 `tick` 文案、输出字段改为轮/回合顺位口径。
- mock fixtures、test helpers、服务端与 web/admin 测试断言同批更新，不留旧词。

### 4. 文档

- `docs/action-order.md` 改名为 `docs/round.md`（H1「行动轮」），内容按「容器 + 快照 + 回合账」重写边界；更新 `docs/README.md` 索引与全仓交叉引用。
- 同批更新 `turn-flow.md`、`game-jobs.md`、`stage.md`、`debug-workflow.md`、`database.md`、`numbers.md`、`actor-actions-memory.md`、`state-model.md`、`agents.md`、`llm.md`、`background-jobs.md` 及代码注释里的 `docs/action-order.md` 引用。
- 清掉旧口径：`轮次` / agent loop 的「轮」不再与行动轮混用；「收轮」按新正名保留为行动轮完成的动词，不再与「收尾」混用。

### 5. 收尾验证

- `pnpm db:reset --yes` 后 `pnpm db:seed`。
- `pnpm lint`。
- `pnpm -C apps/server test:run`。
- `node .pi/skills/engine-terms/scripts/check-terms.mjs`，处理报告里的旧词残留。
