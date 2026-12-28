# 命中结算模块重构

## 目标

`game/settlement/` → `game/hit-settlement/`，并把两处放错层的文件搬走，模块只留命中结算的「快照 → 计算 → 落账」。

| 文件 | 内容 |
| --- | --- |
| `types.ts` | `HitRole`、`HitActorSnapshot`、`HitItemSnapshot`、`HitInput`、`HitOutcome`、`HitResult`、`HitTemplatedObservation` |
| `snapshot.ts` | `buildHitActorSnapshot`：生成出手者 / 受影响者的命中快照 |
| `settle.ts` | 纯计算：`settleHit`、`settleAdditionalHitDamage`（原 `settle`、`settleAdditionalDamage`） |
| `apply.ts` | 落账：`applyHitSettlement`（原 `applySettlement`） |

搬出：

- `resolved-rules.ts` 的 `resolveRules` + `ResolvedRules` → `values/rule-snapshot.ts` 的 `resolveRuleSnapshot` + `RuleSnapshot`（文档称「规则快照」，不专属命中）。
- `action.ts` 的 `applyItemAction` / `applyUnarmedAction` → `actions/hit-action.ts` 的 `applyItemHit` / `applyUnarmedHit`（动作层共享入口，归 `actions/`）。

## 流程边界

真正出命中的 5 条：`strike`、`cleave`、`brawl`、对角色且声明伤害 op 的 `use`、`agents/affixes/run.ts` 的词缀追加伤害；后者的观察 op 由该 agent 直接写，不走本模块。

复用同一条静态词缀管线但不出命中的 2 条：对舞台 / 锚点的 `use`、`fit`（`hit: false`、零生命效果），保留在同一模块里，在模块注释与文档写清边界。

不归本模块：状态效果 DOT/HOT（`status-effects/tick.ts` 直接写生命，属效果结算）、死亡宣布与尸体收尾。

## 命名对照

| 现在 | 目标 |
| --- | --- |
| `game/settlement/` | `game/hit-settlement/` |
| `settle` | `settleHit` |
| `settleAdditionalDamage` | `settleAdditionalHitDamage` |
| `applySettlement` | `applyHitSettlement` |
| `Settlement*` 类型（含 `SettlementHitResult`） | `Hit*`（`HitResult`） |
| `ActorSnapshot` / `ItemSnapshot` / `buildActorSnapshot` | `HitActorSnapshot` / `HitItemSnapshot` / `buildHitActorSnapshot` |
| `applyItemAction` / `applyUnarmedAction` | `applyItemHit` / `applyUnarmedHit` |
| `resolved-rules.ts` / `ResolvedRules` | `values/rule-snapshot.ts` / `RuleSnapshot` |

## 步骤

1. `git mv apps/server/src/game/settlement apps/server/src/game/hit-settlement`。
2. 新建 `values/rule-snapshot.ts`（`RuleSnapshot` / `resolveRuleSnapshot`），改 `actor-plan/apply.ts`、`actions/registry.ts`、`agents/affixes/run.ts` 等引用。
3. 新建 `actions/hit-action.ts`（`applyItemHit` / `applyUnarmedHit`），改 `actions/strike.ts`、`use.ts`、`fit.ts`、`brawl.ts` 的引用；`cleave.ts` 直接调快照、计算、落账，同步改名。
4. 改 `hit-settlement/` 内导出与类型名（见上表），同步 `agents/affixes/run.ts` 与 `actions/registry.ts`。
5. 改测试：`test/settlement.test.ts`、`test/cleave.test.ts` 等引用导出名与路径的用例；全仓搜 `settlement/`、`Settlement`、`settle(` 确认无残留（`effect-settlement`、`settleAfterCommit`、`CorpseSettlement` 不在范围）。
6. 改文档与注释：`docs/agents.md`、`docs/numbers.md`、`docs/rules.md`、`docs/attributes.md`、`docs/affixes.md`、`docs/turn-flow.md`，以及 `values/combat.ts`、`debug-workflow.md` 等处的路径引用。
7. 验证：`pnpm typecheck:fast`、`pnpm lint`、`pnpm --filter @ai-trpg/server test:unit`（有库再跑 `pnpm test:db`）、`node .pi/skills/engine-terms/scripts/check-terms.mjs`。

## 范围外

- `agents/effect-settlement/`、`game-ops/play.ts` 的 `settleAfterCommit` / `settleTurnDeaths`、`game-ops/deaths/` 的 `settle*` / `CorpseSettlement`。
- `DeathReport.settlement` 是请求面字段，改名会动 API 契约与生成物，需单独决定。
- 改完后把「裸 `settle`」补进 `docs/terminology.md` 的废弃说法表。
