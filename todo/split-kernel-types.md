# 拆分 kernel 类型文件

`apps/server/src/game/kernel/types.ts`（1223 行、151 个导出）是全仓唯一超长模块，按领域切开。禁二次导出照旧，不建 barrel，不新增 `index.ts` 门面；类型与既有行为模块同住（`status-effects.ts` 已经这么写）。

待确认的是下面这张归属表与「引用点一次性改写」这个做法。

## 归属表

| 目标文件 | 搬走的内容 | 现行号 |
| ------------------- | ---------------------------------------------------- | ------- |
| `item-kinds.ts` | `ItemKind`、大类标签、`isStackableKind`/`isEquipmentKind`、槽位常量与标签表、`Appearance*`、`ConditionState` | 16–104 |
| `world-function.ts` | `WORLD_FUNCTION_TYPES`、`WorldFunction`、`FUNCTION_PROMPT_*`、`FunctionPrompts` | 106–122 |
| `stage-anchor.ts` | `StageAnchor*`、`PassageState`、`TraversalState` | 124–158 |
| `actor-action.ts` | `SayAction`…`RevealAction`、`ActorAction`、`ActionKind`/`ActionClass`、各类 `*ActionKind`、`StageAction(Kind)` | 251–508 |
| `plan.ts` | `IdentityBinding`、`RouteQuery`/`RouteFailure`、`ActorPlan`、`StagePlan`、`WorldAction(Kind)`、`WorldPlan` | 509–568 |
| `item-state.ts` | `ItemIdentity`…`ItemState`、`ItemChoice`、`ItemVariantFrozenFields` | 569–661 |
| `actor-state.ts` | `SignatureState`、`ActorState` 三分区、`StageOpeningBriefingEntry`、`GrantedStatusEffect`、`StageState` 三分区 | 663–770 |
| `world-state.ts` | `ConnectionState`、`StagePassage*`、`MessageState`、`PlayerState`、`WorldState` 三分区、`StageVisitState` | 766–925 |
| `action-order.ts` | `ActionOrder*` 整组 | 921–1027 |
| `death.ts` | `CorpseTaskState`、`DeathDeclaration`/`Settlement`/`Report`、`DeathTrigger` | 1027–1057、1115–1150、1186–1195 |
| `game-state.ts` | `GameStatus`、`GameState`、`GameStateSlice`、`TurnDelivery`、`*TurnResult`、`TurnStep(Reporter)` | 1057–1095、1151–1223 |
| `signature-name.ts` | `SignatureNameState`、`SignatureNameSource` | 1096–1113 |
| `state-partition.ts` | `StatePartitionChecks`（状态类型的最上游消费者） | 869–911 |

三个已有行为模块吸收各自领域的类型，不另建文件：

- `affixes.ts` ← `AffixMode`…`AffixTriggers`、`AffixStaticSummary`、`AffixTargetOutcome`、`AffixFollowUp`（160–250，89 → 约 180 行）
- `witness.ts` ← `WITNESS_REFS`、`WitnessRef`、`WitnessSegment`、`WitnessTemplate`（181–187，71 → 约 85 行）
- `message-payload.ts` ← `MessageVisibility`（13，51 → 约 60 行）

## 待办

- 确认归属表与文件名（`actor-action.ts` 拆完约 260 行，偏大；要再切「沟通 / 穿戴 / 位置 / 战斗」四份的话现在说）。
- 按表建文件，注释与 JSDoc 原文搬迁，不动任何形状与措辞。
- 一次性脚本按「符号 → 归属文件」改写 163 处 import（157 个文件，含 `test/` 与 `seeds/`），跨领域的名字拆成多行 import；脚本不入库。
- 删 `apps/server/src/game/kernel/types.ts`；不加 `index.ts`、不改 `check-reexports.mjs` 与 `biome.json`。
- 跑 `pnpm typecheck:fast`、`pnpm lint`、`pnpm --filter @ai-trpg/server test:unit`，全绿后交还。

`StatePartitionChecks` 若搬迁后需要跨文件断言，允许它只 import 不导出实现，保持编译期穷尽检查不变。
