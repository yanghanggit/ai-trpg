# 行动轮与回合顺位正名

目标：把行动轮体系拆成两个概念——容器是**行动轮**（`round`），快照是**回合顺位**（`turn-order`）；同批清理连带命名。

原则：每一步自成一批，可单独提交并停下查看。停下时 `pnpm lint` 与 `pnpm -C apps/server test:run` 应通过；涉及契约的步骤先 `pnpm gen:api`，涉及表结构的步骤更新基线并重灌测试库。

## 正名表

| 现名 | 正名 | 标识符 |
| --- | --- | --- |
| 「轮次」/ `round`（agent loop） | 迭代 | `iteration` |

## 分步计划

| 步骤 | 做什么 | 停下时看什么 |
| --- | --- | --- |
| 1 | 收回「轮」：agent loop 的 `轮次` / `round` → 迭代 / `iteration` | 文档与界面里的「轮」只指行动轮 |
| 2 | 收尾验证与删 TODO | 重灌、lint、服务端测试、术语检查全绿，删本文件与索引行 |

### 第 1 步：收回「轮」

- agent loop：`round` / `maxRounds` / `onRound` / `AgentLoopRoundContext` → `iteration` / `maxIterations` / `onIteration` / `AgentLoopIterationContext`。
- 作业进度与 UI 文案「第 2/4 轮」→「第 2/4 次推理」（不用「步」，避免与作业进度 `progress.step` 撞词）；trace 标题与文件名同批改。
- 文档 `terminology.md`、`llm.md`、`background-jobs.md`、`game-jobs.md`、`stage.md` 中的旧「轮次/本轮」口径清理；相关测试与 mocks。
- 停下可看：`rg "轮次|maxRounds|onRound"` 只剩自然语言里明确指行动轮的用法，模型循环统一叫迭代。

### 第 2 步：收尾验证

- `pnpm db:reset --yes` 后 `pnpm db:seed`。
- `pnpm lint`。
- `pnpm -C apps/server test:run`。
- `node .pi/skills/engine-terms/scripts/check-terms.mjs`，处理旧词残留。
- 删掉本文件并把 `todo/README.md` 的索引行去掉。
