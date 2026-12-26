# ActorState 分区重构（方案 B）

保持扁平字段访问，把 `ActorState` 拆成可复用的分组类型，冻结字段标 `readonly`，加编译期穷尽断言，并把分区原则写成开发文档。不改数据库、路由契约与运行时行为。

## 字段分组

| 组 | 字段 | 规则 |
| --- | --- | --- |
| 身份寻址 | `id`、`seq` | 建局分配，永不改 |
| 建局冻结内容 | `key`、`name`、`profile`、`stats`、`isDefaultPlayerActor`、`knowledgeAccess`、`actions` | 来自 `Actor` 定义，建局后不写；`readonly` |
| 运行时状态 | `appearance`、`conditions`、`signature`、`hp`、`concealed`、`equipment`、`statusEffects`、`items`、`dropBagItems` | 运行时可变，由具名原语写；`ActorState` 只带当前快照 |

- `statusEffects` 双源：建局从内容注入，落库后以行为准，按「内容做种子、运行时行是真相」归运行时组。
- 不进 `ActorState` 的运行时事实：`stageId`（位置归 `stage.actors`）、`deathDeclaredAt`（死亡宣布簿记，只在 row 与结算快照）、memory / `signature_names` / `stage_visits` / 控制绑定 / 顺位；文档里写明归属。
- 侧表投影与「actors 行本行状态」在类型上同属运行时组；存储归属（哪张表）写进文档的字段表，不另拆类型。

## 改动清单

- `apps/server/src/game/kernel/types.ts`：拆出 `ActorIdentity` / `ActorFrozenFields` / `ActorRuntimeFields`，`ActorState` 取三者交集；冻结字段标 `readonly`；加编译期断言：`keyof ActorState` 被三组穷尽覆盖、三组 key 互不重叠。
- `docs/data-driven.md`：新增「运行时状态的分区」一节，写入下列原则与「新增字段检查表」。
- 完成后删掉本文件并更新 `todo/README.md`。
- 不动的：DB schema / 迁移、`ActorRow`、REST 契约与 client / admin 投影、`StageState` / `WorldState` / `ItemState`（后续另评估）。

## 写入文档的原则

1. `ActorState` 是只读读模型，不是可写聚合；写只走具名持久化原语。
2. 字段先归组再进 `ActorState`；编译期穷尽断言兜底，新增字段不能裸加。
3. 建局冻结字段 `readonly`，运行时不回写；内容改了不回改已建的局。
4. 每个运行时字段登记：写入口、存储位置（本行 / 侧表 / 派生）、是否进快照与恢复、是否进客户端 / 管理端投影、是否参与观察渲染与信息披露、是否进结算快照及取动作前值还是当时值。
5. 派生值不进 `ActorState`（`maxHp`、伤害 / 格挡读数、可用动作、感知名单等现算），除非是某次动作必须冻结的快照。
6. 当前值不携带来源：`concealed` 这类布尔只表示当前状态；将来装备 / 状态效果赋予隐匿的来源与回收另建模。
7. 不在 `ActorState` 的运行时事实必须明确归属，新字段不得含糊。

## 验证

- `pnpm typecheck`：`readonly`、编译期断言与调用方影响。
- `pnpm --filter @ai-trpg/server test:unit`；类型与装配映射若触及库档再跑 `pnpm --filter @ai-trpg/server test:run`。
- `pnpm lint`（含 `lint:md`）。

待定：

- 原则文档放在 `docs/data-driven.md`（定义 vs 状态的自然位置）还是单开 `docs/state-model.md`（以后推广到 Stage / World / Item 更顺）？默认写进 `docs/data-driven.md`。
