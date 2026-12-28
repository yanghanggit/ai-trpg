# 结算与计划模块重构

结论：两处都不能只改名。

- `game/settle-plan/` → `game/actor-plan/`，并把动作解析类型搬回 `actions/`、把「当时」状态文案搬去 `memory/`；导出统一叫 `applyActorPlan`，与已有的 `applyStagePlan` / `applyWorldPlan` 同族。
- `game/settlement/` → `game/hit-settlement/`，把规则快照搬去 `values/`、把动作入口搬去 `actions/`；模块只留命中结算的「快照 → 计算 → 落账」。
- 这不是大规模重写：行为不变，是 2 个目录改名、3 处文件搬迁、1 处依赖方向修正，把概念与归属一次摆正。

## 一、plan 不止 actor 有

三个 plan 都定义在 `kernel/plan.ts`，都有「产出计划 → 落账」两段：

| 计划 | 产出方 | 落账入口 | 驱动 |
| --- | --- | --- | --- |
| `ActorPlan` | `agents/actor-turn/plan-session.ts`；玩家端 `player/turn.ts` 直接构造 | `game/settle-plan/` 的 `settleActorPlan` | agent 与 player |
| `StagePlan` | `agents/stage-turn/plan-session.ts` | `agents/stage-turn/arbitrate.ts` 的 `applyStagePlan` | agent |
| `WorldPlan` | `agents/world-turn/plan-session.ts` | `agents/world-turn/arbitrate.ts` 的 `applyWorldPlan` | agent |

所以：

- 「只有 actor 的计划落账做成 `game/` 模块」是合理的——它同时被玩家提交路径调用，玩家路径没有 agent 回合外壳；stage / world 的计划只有 agent 驱动，留在各自 `agents/*-turn` 里也合理。不该为了对称把三家合进一个大模块，它们的事务范围、写入目标与拒绝语义都不同。
- 不合理的是名字：`settle-plan` 不带 `actor`，读起来像三种计划的通用落账；函数名也和两位兄弟不一致。统一动词为「落账」：`applyActorPlan` / `applyStagePlan` / `applyWorldPlan`。
- 模块内部还混着不属于「计划落账」的东西：`types.ts` 里 22 个动作的 `Resolved*` 类型被 `actions/` 反向引用，形成 `actions/ ↔ settle-plan/` 目录成环；`state-snapshot.ts` 是写给记忆的「当时」状态文案，却和命中快照共用 `snapshot` 一词。这两处应搬走。

## 二、命中与伤害：全局清单

| 流程 | 触发 | 出命中 | 走现 `settlement/` | 说明 |
| --- | --- | --- | --- | --- |
| 挥击 `strike` | 武器 `strike` 词缀 | 恒命中 | 是 | 单体，`applyItemAction` |
| 横扫 `cleave` | 武器 `cleave` 词缀 | 恒命中 | 是 | 多目标，共享发起者快照，绕过入口自己循环 |
| 肉搏 `brawl` | 固有动作，无词缀 | 恒命中 | 是 | 伤害取快照 `actor.damage`，`applyUnarmedAction` |
| 对角色使用 `use` | 道具 `use` 词缀 | 仅声明伤害 op | 是 | 可只出观察模板，此时不命中 |
| 对舞台 / 锚点使用 `use` | 道具 `use` 词缀 | 从不命中 | 是 | 只出观察模板与静态条目，禁伤害 op |
| 对上 `fit` | 道具 `fit` 词缀 | 从不命中 | 是 | 只出观察模板与静态条目，禁伤害 op |
| 落账之后的词缀追加 | `agents/affixes/run.ts` | 可追加伤害 | 是 | 同目标求和后走 `settleAdditionalDamage`；观察 op 由该 agent 直接写，不过本模块 |
| 状态效果 DOT / HOT | 回合末 `status-effects/tick.ts` | 不涉及 | 否 | 直接 `damageActor` / `healActor`，不吃格挡、不吸血、无观察；属效果结算，不是命中结算 |
| 死亡宣布与尸体收尾 | 任何致死之后 | 不涉及 | 否 | 不计算伤害 |

要点：

- 真正的命中只有 5 条：`strike` / `cleave` / `brawl` / 对角色且带伤害 op 的 `use` / 词缀 agent 追加伤害。`fit` 与对舞台的 `use` 只是复用同一条静态词缀与观察模板管线，产出 `hit: false` 与零生命效果。
- 这个混用不值得再切一个模块：静态词缀求值、`staticEntry` 与观察模板本来就由同一条循环产出，切开只会让两个入口互相搬运结果。保留在一个模块里，在模块注释与文档里写明边界即可。
- 状态效果 DOT/HOT 不走这里是有意的语义差别（效果结算不是一次命中），不要为了「统一伤害出口」把它并进来。
- `kernel/affixes.ts` 已有 `HitAction`（不含 `fit`）与 `AFFIX_TRIGGER_RULES`（`fit` 的 `alwaysHits` 为 false），命名与边界已有类型依据。

## 三、为什么不是纯改名

1. **目录成环**：`actions/*.ts`（22 个文件）从 `settle-plan/types.ts` 取自己的 `Resolved*` 类型，而 `settle-plan/` 又从 `actions/registry.ts` 取 `actionSpec`。动作的解析形状本来就属于动作目录，搬到 `actions/types.ts` 后依赖变成 `actor-plan → actions` 单向。
2. **规则快照放错层**：`ResolvedRules` / `resolveRules` 住在 `settlement/types.ts`，害得 `actor-plan`、`actions/registry`、`agents/affixes` 都为了规则类型依赖命中模块。规则快照不专属命中，搬到 `values/`，名字改成与文档「规则快照」一致的 `RuleSnapshot` / `resolveRuleSnapshot`。
3. **动作入口放错层**：`settlement/action.ts` 的 `applyItemAction` / `applyUnarmedAction` 是动作层的共享入口（`strike` / `use` / `fit` / `brawl` 调它），和 `settlement/` 的纯计算 + 落账库职责不同。搬到 `actions/` 后命中模块不再决定「哪个动作怎么调」，只提供命中机制。
4. **两个 snapshot 撞名**：`settlement/types.ts` 的 `ActorSnapshot` 是命中快照；`settle-plan/state-snapshot.ts` 是记忆用的「当时」状态文案。后者搬到 `memory/state-note.ts`，名字各归其位。
5. **导出名过泛**：`settle` / `applySettlement` / `settleAdditionalDamage` / `Settlement*` 都不点明宿主是命中；`applySettlement` 还和 `applyCorpseSettlement` 同前缀不同域。统一成 `Hit*` / `settleHit` / `applyHitSettlement`。

## 四、目标结构

### `game/actor-plan/`（原 `settle-plan/`）

| 文件 | 内容 |
| --- | --- |
| `index.ts` | 公开入口 `applyActorPlan`：空计划 / 未完成兜底 wait、顺序提示、轨迹、`appearanceDue` 意图 |
| `apply.ts` | 原 `plan.ts` 的事务核心，模块内使用，不再对外叫 `settlePlan` |
| `resolve.ts` | 计划校验与解析成 `ResolvedPlan` |
| `normalize.ts` | 对话段 / 动作段稳定分区 |
| `stage-context.ts` | 事务内舞台可见性缓存，留作模块内部件 |
| `types.ts` | 只留 `ResolvedPlan`、`ApplyActorPlanOptions`、`ApplyActorPlanResult` |

搬出：

- `ResolvedSay` 等 22 个 `Resolved*` 与 `ResolvedAction` → `actions/types.ts`（与动作定义、`registry.ts` 同属一处）。
- `describeMemoryState`（原 `state-snapshot.ts`）→ `memory/state-note.ts`。

### `game/hit-settlement/`（原 `settlement/`）

| 文件 | 内容 |
| --- | --- |
| `types.ts` | `HitRole`、`HitActorSnapshot`、`HitItemSnapshot`、`HitInput`、`HitOutcome`、`HitResult`、`HitTemplatedObservation` |
| `snapshot.ts` | `buildHitActorSnapshot`：生成出手者 / 受影响者的命中快照 |
| `settle.ts` | 纯计算：`settleHit`、`settleAdditionalHitDamage`（原 `settle`、`settleAdditionalDamage`） |
| `apply.ts` | 落账：`applyHitSettlement`（原 `applySettlement`） |

搬出：

- `resolved-rules.ts` 的 `resolvedRules` + `ResolvedRules` → `values/rule-snapshot.ts` 的 `resolveRuleSnapshot` + `RuleSnapshot`。
- `action.ts` 的 `applyItemAction` / `applyUnarmedAction` → `actions/hit-action.ts` 的 `applyItemHit` / `applyUnarmedHit`。

保持不动的：`apply.ts` 里逐条写生命、公共事件、观察、舞台记忆与 `staticEntry` 的逻辑；`fit` / 舞台 `use` 仍走 `applyItemHit` 到 `applyHitSettlement`，只是 `hit: false`。

### 调用方入口保持两条

- 动作路径：`actions/strike.ts` / `use.ts` / `fit.ts` → `actions/hit-action.ts` → `hit-settlement/`。
- 推理追加路径：`agents/affixes/run.ts` 直接调快照、`settleAdditionalHitDamage`、`applyHitSettlement`（与现在同形，只换名字）。

## 五、命名对照

| 现在 | 目标 | 理由 |
| --- | --- | --- |
| `game/settle-plan/` | `game/actor-plan/` | 明确所有者；与 `ActorPlan` 一致 |
| `settleActorPlan` | `applyActorPlan` | 与 `applyStagePlan` / `applyWorldPlan` 同族，中文对应「落账」 |
| `settlePlan` | `applyActorPlanTransaction`（仅模块内） | 去掉第二层泛名 |
| `SettleActorPlanOptions` / `SettlePlanResult` | `ApplyActorPlanOptions` / `ApplyActorPlanResult` | 跟随入口动词 |
| `game/settlement/` | `game/hit-settlement/` | 限定为命中结算 |
| `settle` | `settleHit` | 纯计算端；中文「结算」 |
| `settleAdditionalDamage` | `settleAdditionalHitDamage` | 同一动词族 |
| `applySettlement` | `applyHitSettlement` | 落账端；与 `applyCorpseSettlement` 分开 |
| `Settlement*` 类型 | `Hit*` 类型 | 点明宿主；`SettlementHitResult` 直接收成 `HitResult` |
| `applyItemAction` / `applyUnarmedAction` | `applyItemHit` / `applyUnarmedHit` | 明确产出是一次命中结算 |
| `resolved-rules.ts` / `ResolvedRules` | `values/rule-snapshot.ts` / `RuleSnapshot` | 对应文档「规则快照」，脱离命中模块 |
| `state-snapshot.ts` | `memory/state-note.ts` | 与命中快照分开，归记忆层 |

## 六、步骤

1. 拍板第四节的目标结构与第五节的名字；若只想先做一半，先做 `actor-plan`（含打断成环），因为收益最大。
2. 不改行为的结构搬迁：新建 `actions/types.ts` 收 `Resolved*`；新建 `values/rule-snapshot.ts`；搬 `memory/state-note.ts`；搬 `actions/hit-action.ts`；`git mv` 两个目录。
3. 改导出与类型名（第五节），同步全部 import；重点检查 `actions/registry.ts`、`agents/affixes/run.ts`、`player/turn.ts`、`agents/actor-turn/turn.ts`。
4. 改守卫与测试路径：
   - `test/persistence-boundary.test.ts` 白名单 `"settle-plan/"` → `"actor-plan/"`，注释同改。
   - `test/prompt-audit.test.ts` 两处 `settle-plan/index.ts` 路径断言。
   - 10 个引用 `settleActorPlan` 的用例、`actor-turn-plan.test.ts` 的 `normalizeActorPlan` 路径、`settlement.test.ts` 的导出与类型名。
5. 改文档与代码注释里的路径与旧名：`docs/agents.md`、`docs/numbers.md`、`docs/rules.md`、`docs/attributes.md`、`docs/affixes.md`、`docs/turn-flow.md`，以及 `agents/actor-turn/prompt-hints.ts`、`action-order/turns.ts`、`game-ops/play.ts`、`values/combat.ts`、`persistence-boundary.test.ts` 的注释。
6. 若文档措辞引入或改动词条，同步 `docs/terminology.md`（至少核对「结算」「结算快照」「落账之后」三行的标识符口径）。
7. 验证：`pnpm typecheck:fast`、`pnpm lint`、`pnpm test:run`（无库时至少 `pnpm test:unit`）、`node .pi/skills/engine-terms/scripts/check-terms.mjs`。

## 七、范围外（先记下，不在本次改）

- `agents/effect-settlement/`、`game-ops/play.ts` 的 `settleAfterCommit` / `settleTurnDeaths`、`game-ops/deaths/` 的 `settle*` / `CorpseSettlement`。
- `DeathReport.settlement` 是请求面字段，改名会动 API 契约与生成物，需单独决定。
- 状态效果 DOT/HOT 目前不写观察、不吃格挡；这是效果结算的另一套语义，不并入命中结算。
- 本次改完后，再把「裸 `settle`」补进 `docs/terminology.md` 的废弃说法表，交给 `check-terms.mjs` 守住。
