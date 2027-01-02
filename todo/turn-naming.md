# 回合计划与 apply / settle 命名

分支 `refactor/turn-naming`。分两块：A 是本回合计划那套词（已讨论），B 是「apply = 落账、settle = 结算」的全局审阅结论。

## A. 回合计划命名（已确认）

| # | 做什么 | 文件 |
| --- | --- | --- |
| A1 | 局部变量 `settled` 改 `plan`：它指「定型后交给落账层的计划」，与 `actor-turn/turn.ts` 对齐 | `game/player/turn.ts:436` |
| A2 | actor 侧的「收尾」统一改「终结」：工具是终结工具，`收尾` 只留给尸体收尾 | `actor-turn/prompt.ts:167`、`prompt-hints.ts:114`、`tools.ts:4`、`tool-names.ts:2`、`turn.ts:292`、`plan-session.ts` 注释与「计划已收尾」文案、`docs/action-classes.md:22`、`docs/agents.md:61`、断言 |
| A3 | 内部 `freeze()` 改名 `snapshot()`，与 stage / world 两处 plan-session 一致；`freeze` 只留给 `finish()` 那一下 | `actor-turn/plan-session.ts` |
| A4 | 类型 `TurnPlanSession` 不改名：actor / stage / world 是同族三处，改名波及三处且无实质收益；改为在类型注释首行写明「一次性草稿本兼提交门，不是持久会话」 | `actor-turn/plan-session.ts` |

## B. apply / settle 全局审阅

口径拟写进 `docs/terminology.md` 机制词：

- **落账**（`apply*`）：写事务内把计划写进世界，apply 只在落账事务里出现。
- **结算**（`settle*`）：不进落账事务的计算与追加——可以是纯计算（命中结算），也可以是提交后的追加段（落账之后）。

| # | 发现 | 处理 | 位置 |
| --- | --- | --- | --- |
| B1 | `applyTurnAppearance` 在落账之后的外观段，却是 apply | 改 `settleTurnAppearance`（3 个调用点） | `game-ops/play.ts:539`，调用在 `play.ts:399`、`plans.ts:431`、`play.ts:726` |
| B2 | `applyDeathSettlement` 只把 settlement 合并进报告对象，不写库 | 改 `recordDeathSettlement` | `game-ops/death-report.ts:11`，调用在 `corpse-settle.ts:51` |
| B3 | `applyWearEdit` 只改换装草稿对象，不写库 | 改 `computeWearEdit` | `game-ops/wear-draft.ts:188` |
| B4 | api-client 的 `function settled(...)` 只是组 `advanced` 结果的构造器，与结算无关 | 改 `advancedResult`（可选） | `packages/api-client/src/orchestration.ts:198` |
| B5 | `applyRemovals` 事务外写库，但它是 `settleAgentStatusEffects` 内部的写助手；apply = 写库，可留 | 不改 | `game/agents/effect-settlement/run.ts:197` |
| B6 | 动作层 `apply*`（`applyActorPlan` / `applyStagePlan` / `applyWorldPlan` / `applyHitSettlement` / 各 `applyX` 动作）、作业态 `applying`：都是落账事务内写，合规 | 不改 | — |

## 待你确认的决策

1. **命中结算**（`game/hit-settlement/`）：`settleHit` 是纯计算、在落账事务内跑，`applyHitSettlement` 写库。按上面口径「结算可以在事务内，只是不进落账事务的写入」，代码不用动、规则里写清；若要求 settle 只能在事务外，则 `settleHit` 得另起词（如 `resolveHit`）。**倾向前者。**
2. **`apply_status_effect`**（模型面工具名与动作 kind）：正名是「施予」，但与 apply 撞名；改要动工具名、动作 kind、提示词与断言。**倾向不改，术语表记一行例外。**
3. **客户端 `finalizing: "收尾中"`**：`finalizing` 是落账后的结算与送达，与尸体收尾撞词；可改「结算中」。**倾向改。**
4. 附带发现（命名之外，未列改动）：world 的 `finish()` 不拒绝重复收尾，actor 与 stage 都拒绝；要不要统一另开一条。

## 验证

- `node .pi/skills/engine-terms/scripts/check-terms.mjs`
- `node .pi/skills/docs-writing/scripts/check-docs.mjs`
- `pnpm lint`、`pnpm typecheck:fast`
- `pnpm -C apps/server test:run`
- 提示词措辞改了：`pnpm db:reset --yes` 再 `pnpm db:seed`
