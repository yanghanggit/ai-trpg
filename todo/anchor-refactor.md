# 锚点重构

以最新的 gate / scenery 设计为参照，彻底重构 anchor。先定语义，再动代码；数据不写兼容层，不迁历史局。

## 现状与遗留问题

- **一个锚点混了四种职责**：抽象可供性（`key` / `name` / `situation`）、具象外观与立绘源（冻结的 `look`）、舞台道具容器（`items`，`pickup` 的来源）、`use` / `fit` 的具象目标（`targetAnchorKey`）。
- **身份分层不对称**：通路进全局身份表，`key` / `name` 全剧本唯一；锚点只在舞台内唯一、不进身份表，却同样有 `id` / `seq` / `key`。锚点 `look` 与道具 `look` 同形，但不在 `item_identities`。
- **生命周期不对称**：通路运行时不可增删，锚点可由 `add_anchor` / `remove_anchor` / `update_anchor` 增删改，并受 `MAX_STAGE_ANCHORS = 8` 约束；通路 `situation` / `name` 可改写，锚点 `look` 冻结且没有 `description`。
- **承载不对称**：通路的具象外观委托给至多一件 `scenery` Item（`stage_items.gate_key`，文本冻结、不可转移）；锚点自带 `look` 并直接承载任意多件可转移道具（`stage_items.anchor_key`），且禁止 `scenery`。`stage_items` 目前用 `anchor_key` / `gate_key` 二选一约束作用域。
- **寻址与观察分裂**：`pickup` 地址是 `(锚点 key, 道具序号)`，`use` / `fit` 指向锚点用 `targetAnchorKey`、指向布景用 `targetItemSeq`；观察模板分别引用 `anchor` 与 `scenery`。
- **移除会吞道具**：`remove_anchor` 连带删除锚点上的全部 `stage_items`，事件摘要只写带走了哪些名字；被连带移除的道具没有消失原因与可追溯去向。
- **立绘绑定绑在锚点身份上**：按 `id` / `seq` 绑定，移除后同 key 重建是新实体，旧立绘绑定不会沿用；重构时要决定立绘源是否仍属于锚点。
- **命名空间只到舞台**：锚点与通路同名同 key 合法（测试世界即如此）；运行时 `add_anchor` 的改名与新增只在舞台内判重，不占任何身份表。

## 建议

- 先明确新锚点概念要保留哪些职责，再把「抽象位置 / 可供性」与「具象物 / 容器」按 gate / scenery 的口径拆开或重组；不要继续用同一个实体同时承担四件事。
- 若锚点继续是舞台级实体：统一它与通路在「身份表、命名作用域、运行时可增删性、容量、文本字段、立绘源」上的口径，写成一张对照表再实现。
- 若锚点要 Item 化：明确新的大类或字段、与 `scenery` 的关系、`stage_items` 是否还需要 `anchor_key`、`pickup` / `use` / `fit` 是否统一为道具序号寻址。
- 明确运行时增删的边界：是否允许移除仍挂有道具的锚点；若允许，道具是阻止、转移、进掉落与舞台事件，还是改为不可移除。
- 明确观察模板与客户端契约：`anchor` / `scenery` 是否合并为同一种具象目标引用，`ViewerAnchor` / `AnchorCard` / `AnchorPanel` / 立绘入口如何随之变化。
- 数据层一次改净：内容 schema、`stages` 行内 JSON、`stage_items` 约束、快照恢复与图投影同批改，不写双读兼容。

## 待定决策

- 锚点是否仍是舞台级独立实体，还是变成 Item 大类 / 舞台挂载物。
- `look` 与 `items` 是否拆分：外观是否改由 `scenery` 或专门的具象物承载。
- 锚点是否进全局身份表；若仍局部唯一，与通路的命名边界如何解释。
- 运行时 `add_anchor` / `remove_anchor` / `update_anchor` 保留哪些；`MAX_STAGE_ANCHORS` 是否保留。
- 锚点上的道具是继续挂在锚点下，还是舞台道具统一挂到新的场地位置 / 直接寻址。
- 内容层初始锚点是否仍由 `Stage.anchors` 声明，是否允许声明时直接带道具。

## 重构涉及面

- 内容定义与校验：`world-definition/types.ts`、`schema.ts`、`invariants.ts`、`item-schema.ts`、`entity-identity/{content,game,types,registry}.ts`。
- 存储与装配：`db/schema.ts`（`stages.anchors`、`stage_items` 约束）、`create-game/stages.ts`、`game-state.ts`、`persistence/{stages,items}.ts`、`game-ops/{restore,graph}.ts`。
- 舞台仲裁：`kernel/stage-anchor.ts`、`kernel/actor-action.ts`、`agents/stage-turn/{anchors,gates,tools,toolkit,context,prompt,arbitrate,effects,plan-session}.ts`、`MAX_STAGE_ANCHORS`。
- 角色行动与词缀：`stage-state/{anchors,gates,locate}.ts`、`actions/{pickup,use,fit,registry,types}.ts`、`lookup.ts`、`player/{request,turn}.ts`、`agents/affixes/{prompt,run,tools}.ts`、`kernel/{affixes,observation-template,observation-text/*,state-partition}.ts`、`observations/templated.ts`。
- 读侧与记忆：`client-view/{anchors,gates,types,stage,actions}.ts`、`memory/{prompts,stage-opening,state-note}.ts`。
- 前端：Web 的 `AnchorCard` / `AnchorPanel` / `stageView` / 草稿与布局；Admin 的 `StagePanel`。
- 内容与测试：`apps/server/seeds/**`、`apps/web/src/mock/fixtures/**`、`apps/server/test/**`、Web 页面测试。
- 文档：`docs/{stage,items,naming,terminology,state-model,seed-authoring,information-disclosure,hand-card-use}.md`、本目录索引。
