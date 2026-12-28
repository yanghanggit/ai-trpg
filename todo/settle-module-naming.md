# 结算模块命名

结论：`game/settlement` 与 `game/settle-plan` 都要改名。两者的问题不是「动词不能做模块名」，而是**裸 `settle` 一词在本仓库同时承担了四个不同的中文概念，且两个模块名都没带所有者限定**，读目录会读反。

## 现状：`settle` 承担了什么

| 出现处 | 实际含义 | 文档里的中文正名 |
| --- | --- | --- |
| `settlement/settle.ts` 的 `settle()` | 读快照、算词缀伤害、减防、截断、吸血，纯计算 | 结算（事务内计算端） |
| `settlement/apply.ts` 的 `applySettlement()` | 把效果写进生命、公共事件与观察 | 落账 |
| `settle-plan/` 的 `settleActorPlan` / `settlePlan` | 校验并解析 actor 计划，事务内逐动作写账、记忆、钟与顺位 | 解析 + 落账 |
| `game-ops/play.ts` 的 `settleAfterCommit()` | 提交之后的状态效果、词缀、外观、死亡 | 落账之后 |
| `agents/effect-settlement/` 的 `settleAgentStatusEffects()` | 状态效果时长与数值推进，再交推理端补后果 | 状态效果结算 |
| `game-ops/deaths/` 的 `settleCorpsePhases()` / `CorpseSettlement` / `applyCorpseSettlement()` | 尸体条件、外观与掉落 | 尸体收尾 |
| `game-ops/play.ts` 的 `settleTurnDeaths()` / `settleDeathsAfterTurn()` | 死亡宣布与收尾 | 死亡宣布、尸体收尾 |

`docs/terminology.md` 已经明确把「结算」（事务内计算端）、「落账之后」（`settleAfterCommit`）与「尸体收尾」分开，但代码里三处都叫 `settle`，文档与标识符互相打架。

## 两个模块各自的问题

### `game/settlement/`

- 边界其实很具体：一次命中动作（`strike` / `cleave` / `use` / `fit` / `brawl`，含推理端追加伤害）的快照 → 词缀判定 → 减防 / 截断 / 吸血 → 落账与观察模板。它不是「结算」这个大类的通用层，却是唯一叫 `settlement` 的目录。
- `settle()` 是全仓最泛的函数名；`applySettlement()` 与 `applyCorpseSettlement()` 同前缀不同域；`SettlementInput` / `SettlementOutcome` / `SettlementRole` / `SettlementHitResult` 都不点明宿主是「一次命中」，其中 `HitResult` 已经自带 `Hit`。
- `action.ts` 是道具动作的入口，`action` 同样泛，且和 `game/actions/` 撞名。
- 模块内纯计算（`settle.ts` / `snapshot.ts`）与写库（`apply.ts` / `action.ts`）混在一个泛名下，名字既没说对象也没说阶段。

### `game/settle-plan/`

- 本项目的 plan 有三个拥有者：`ActorPlan` / `StagePlan` / `WorldPlan`（`kernel/plan.ts`）。舞台与世界的计划分别在 `agents/stage-turn/arbitrate.ts`、`agents/world-turn/arbitrate.ts` 收口，只有 actor 计划走 `game/settle-plan/`；名字不带 `actor`，暗示它是所有计划的通用落账。
- 入口 `settleActorPlan`（`index.ts`）到核心 `settlePlan`（`plan.ts`）越往里越泛，同一个动作两层各起一个名。
- 职责超出「settle 一个计划」：`normalize.ts`（对话 / 动作段分区）、`resolve.ts`（校验、名字与移动模拟，不写库）、`plan.ts`（事务、逐动作落账、钟 / 顺位 / 记忆 / 路线回忆 / 例句 / 死亡触发）、`state-snapshot.ts`（落账后的「当时」状态文案）、`stage-context.ts`（舞台可见性缓存）、`types.ts`（`ResolvedAction` 全家桶，被 20 多个 `actions/*.ts` 引用）。它实际是「actor 回合计划的解析与落账」。
- 命名关系读起来是反的：真正做伤害结算的模块叫泛名 `settlement`，而 actor 计划的解析与落账叫 `settle-plan`，像是 `settlement` 的下位。

## 新名字的判据

1. 用「对象 + 阶段」的名词，不用裸动词；阶段用仓库已有的词：解析（`resolve`）、结算（compute）、落账（`apply` / `commit`）、收尾（`finish`）。
2. 模块名必须带所有者限定：`actor` / `hit` / `effect` / `corpse`，不与别的 plan、别的结算共用裸名。
3. 一个中文概念对应一个英文标识符，与 `docs/terminology.md` 对齐。
4. 模块名与导出前缀一致，不再出现入口带限定、核心掉限定的漂移。

## 候选名字（待拍板）

### `game/settle-plan/` → 首选 `actor-plan`（或 `actor-plan-apply`）

- 对应文档现成的说法「actor 计划的解析与事务边界」；`resolve` / `normalize` / 落账同属一个模块。
- 导出：`applyActorPlan`（入口）、`resolveActorPlan`、`normalizeActorPlan`；`SettleActorPlanOptions` → `ActorPlanApplyOptions`，`SettlePlanResult` → `ActorPlanApplyResult`；`plan.ts` 的核心函数收成模块内实现或 `applyActorPlanTransaction`，不再对外叫 `settlePlan`。
- 备选 `actor-turn-plan`：与 `agents/actor-turn` 对仗，但 `player/turn.ts` 与测试也直接调它，回合语义偏窄。
- 注意：`ActorPlan` 类型仍留 `kernel/plan.ts`，本模块只放执行侧，避免名字与类型定义双份。

### `game/settlement/` → 首选 `hit-settlement`（命中结算）

- 「一次命中动作的结算」是文档原话；加 `hit` 限定后不再与效果、尸体、计划三处混淆，`settle` 只剩「结算」这一个中文对应。
- 导出：`settleHit`（或 `computeHitOutcome`）、`applyHitSettlement`（落账）、`settleAdditionalHitDamage`、`HitInput` / `HitOutcome` / `HitRole` / `HitResult` / `HitTemplatedObservation`；文件 `settle.ts` → `compute.ts` 或 `outcome.ts`，`action.ts` → `item-hit.ts`（或 `hit-action.ts`）。
- 备选 `hit-resolution`：完全避开 `settle`，但 `resolve` 在本仓库已经指「解析」（`resolvePlan`），容易读成「解析一次命中」。
- 备选 `damage-settlement`：贴合伤害数值，但 `fit` 没有伤害、只有观察模板，`heal` 与吸血也在同一模块，外延略窄。

## 范围外（先记下，不在本次改）

- `agents/effect-settlement/`、`game-ops/play.ts` 的 `settleAfterCommit` / `settleTurnDeaths`、`game-ops/deaths/` 的 `settle*` / `CorpseSettlement`。
- `DeathReport.settlement` 是请求面返回的字段（`docs/turn-flow.md` 提到），改名会动 API 契约与生成物，需单独决定。
- 两个模块改名后，再考虑把「裸 `settle`」补进 `docs/terminology.md` 的废弃说法表，交给 `check-terms.mjs` 守住。

## 步骤

1. 拍板两个模块名与导出名（上表候选）。
2. `git mv` 目录，只改路径与 import，不改行为；跑一次类型检查确认无遗漏。
3. 批量改导出与类型名：`settle` / `applySettlement` / `settleAdditionalDamage` / `Settlement*`；`settleActorPlan` / `settlePlan` / `SettleActorPlanOptions` / `SettlePlanResult`。
4. 改测试与守卫里的路径：`test/settlement.test.ts`、`test/persistence-boundary.test.ts` 的 `"settle-plan/"` 白名单、`test/prompt-audit.test.ts` 的路径断言，以及 10 个引用 `settleActorPlan` 的用例文件、1 个引用 `normalizeActorPlan` 的用例文件。
5. 改文档与注释里的路径：`docs/agents.md`、`docs/numbers.md`、`docs/rules.md`、`docs/attributes.md`、`docs/affixes.md`、`docs/turn-flow.md`，以及 `agents/actor-turn/prompt-hints.ts`、`action-order/turns.ts`、`game-ops/play.ts`、`values/combat.ts` 里的路径注释。
6. 若新名字引入新中文词或改词，同步 `docs/terminology.md`（含「结算快照」一行的标识符口径）。
7. 验证：`pnpm typecheck:fast`、`pnpm lint`、`pnpm test:run`（无库时至少 `pnpm test:unit`）、`node .pi/skills/engine-terms/scripts/check-terms.mjs`。
