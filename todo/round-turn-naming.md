# 行动轮与回合顺位正名

目标：把行动轮体系拆成两个概念——容器是**行动轮**（`round`），快照是**回合顺位**（`turn-order`）。

原则：停下时 `pnpm lint` 与 `pnpm -C apps/server test:run` 应通过；涉及契约的步骤先 `pnpm gen:api`，涉及表结构的步骤更新基线并重灌测试库。

## 剩余步骤

| 步骤 | 做什么 | 停下时看什么 |
| --- | --- | --- |
| 收尾验证 | 重灌、lint、服务端测试、术语检查全绿，删本文件与索引行 | 全部通过，无旧词残留 |

- `pnpm db:reset --yes` 后 `pnpm db:seed`。
- `pnpm lint`。
- `pnpm -C apps/server test:run`。
- `node .pi/skills/engine-terms/scripts/check-terms.mjs`。
- 删掉本文件并把 `todo/README.md` 的索引行去掉。
