# 仓库结构清理（待确认）

`src/var-files/` 与 `src/prompt-audit/` 改名落地后，顺带发现的四处可优化项。按顺序做，每条带触发条件；"不做什么"一栏同样需要确认。

## 要改的

| 阶段 | 做什么 | 触发 | 代价／风险 |
| --- | --- | --- | --- |
| A | 把 `seeds/global-rules.ts`、`seeds/world-function-prompts.ts`、`seeds/agents/*` 迁入 `src/`（建议 `src/game/agents/prompts/`），`seeds/` 只留题材数据；同步 `prompt-sites.ts` 登记表与 `prompt-sites-check.ts` 的 `TASK_FILE`/`SYSTEM_FILE` 正则、`scripts/audit-prompts.ts` 的扫描根与 `changedFiles` 路径 | 建议尽快，独立分支 | 中：会改动 `seeds/assemble.ts`、`seeds/index.ts`、多处 import 与测试；迁移后 `audit:prompts` 覆盖面从 199 段扩到含全部框架提示词 |
| B | 清理 `debug` 命名残留：`docs/debug-workflow.md` → `dev-workflow.md`（同批改全仓引用）、`game-ops/debug-files.ts` → `var-file-ops.ts`、`test/debug-snapshot.test.ts` 顺带对齐 | A 评估完再定 | 低：文档改名牵动 10+ 交叉引用，靠 `check-docs` 与 grep 兜底 |
| C | 拆 `routes/games.ts`（1994 行，占 routes 3209 行的 62%）：按资源拆成 games / snapshots / jobs / turns / plans 几个 plugin，与 `routes/schemas/` 已有拆分对齐 | 有人要改 `games.ts` 或做 OpenAPI 变更时 | 中：纯搬运 + 路由注册改造，需回归 `api-game-routes` 用例 |
| D | 统一 `scripts/` 的扩展名（`check-*.mjs` 与 `clean-dev.ts`/`screenshot.ts` 混用 `.ts`/`.mjs`） | 下一次新增根脚本时 | 低：收益小，可只写规则不做 |

## 不建议做的

- `packages/shared`（40 行常量）不拆不并：准入判据清楚，四个包依赖。
- `cli/agent-api/commands/*` 与 `cli/agent-game/commands/*` 不合并：双通道同名同参是刻意设计；参数 schema 抽共享模块可选，但不是这几项的必需。
- `packages/api-client/src/schema.d.ts` 是生成物，不计入重构范围。
- `docs/card-tapping.md` 与 `docs/hand-card-use.md` 已核对不重叠。
- `game-ops/` 的超大文件（`play.ts` 975 行、`restore.ts` 936 行、`plans.ts` 620 行）暂不动：扁平不建子目录是 `dependency-boundary.test.ts` 守护的规则，拆它要先改规则。

## 本地垃圾（不进版本库，随手清）

`apps/web/src/node_modules/.vite/`、`.github/modernize/.runtime/`、`.VSCodeCounter/`，均未跟踪。
