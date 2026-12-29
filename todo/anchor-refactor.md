# 区域（zone）取代锚点

以最新的 gate / scenery 设计为参照，用**区域（`zone`）**替代**锚点（`anchor`）**。区域只负责舞台内的「放道具」容器，不再承担交互点、具象外观、立绘源或 `use` / `fit` 目标。数据不写兼容层，不迁历史局。

## 已定设计

- **正名**：中文用**区域**，标识符用 `zone`。
- **职责**：舞台内的道具容器；`pickup` 从区域取件，道具挂在区域下。`use` / `fit` 的具象目标已由 `gate` / `scenery` 承担。
- **字段**：`key` / `name` / 可选 `situation` / `items?`。不再有 `look`、不再作立绘源。
- **不可变**：区域是舞台的一部分，运行时不能增删；除 `situation` 外全部冻结，`name` / `key` 都不可改。
- **更新**：舞台动作只保留 `update_zone`，只提交 `situation` 的完整现状（省略或空串表示没有现状）；继续做角色名与未打通舞台名的舞台面守卫。
- **容量**：不再有 `MAX_STAGE_ANCHORS`，区域数量由内容定义决定。
- **现状表达**：旧锚点 `look` 彻底删除；区域只靠 `situation` 表达当前状态，道具外观由道具自身 `look` 承担，舞台 `environment` / `profile` 可作呼应。旧立绘入口不再考虑。
- **身份**：新增 `zone` 身份类型与 `zone_identities` 表，和 gate 一样进全局身份管理。
- **路径命名**：内容层仍写舞台内局部 slug key；全局身份 key 用路径 `<stage-key>/<zone-key>`，分隔符为 `/`。
- **名字作用域**：name 只在所属舞台路径内唯一，显示与提示词仍用局部名；身份记录以 `stageKey` 作作用域。
- **标识精简**：区域保留 `id` 与 `key`，不保留 `seq`；`id` 用于身份行 `entityId` 与快照恢复，`key` 为舞台内稳定标识。

## 遗留问题与改造清单

### 1. 内容模型与校验

- `world-definition/types.ts`：删除 `StageAnchor`，新增 `StageZone`；`Stage.anchors` 改为 `Stage.zones`；删除锚点注释与立绘口径。
- `world-definition/schema.ts`：新增 `stageZoneSchema`（`key` / `name` / `situation?` / `items?`）；去掉锚点数量上限；舞台动作枚举以 `update_zone` 替换 `add_anchor` / `remove_anchor` / `update_anchor`。
- `world-definition/invariants.ts`：删除锚点校验，改为区域校验（舞台内 key 与 name 唯一、区域文本守卫、道具名称检查、禁止 `scenery` 进入区域道具）；删除 `MAX_STAGE_ANCHORS` 引用。
- `entity-identity/types.ts`：新增 `zone` 身份类型与中文标签。
- `entity-identity/content.ts`：收集区域身份（路径 key、局部 name、作用域 `stageKey`），删除锚点相关收集。
- `entity-identity/game.ts`：从舞台行收集区域身份，审计建局身份。
- `entity-identity/collisions.ts`、`registry.ts`：支持按作用域判重（区域 name 按 `stageKey` 分组，不能与其它舞台的区域名冲突）；区域 name 冻结，不需要运行时改名路径。

### 2. 数据库与持久化

- `db/schema.ts`：`stages.anchors` 改为 `stages.zones`；`stage_items.anchor_key` 改为 `zone_key`；作用域检查改为 `zone_key` / `gate_key` 二选一。
- `db/schema.ts`：新增 `zone_identities` 表，至少含 `gameId`、`stageKey`（作用域）、`key`（路径）、`name`、`normalizedName`、`entityId`；key 全局唯一，name 按 `(gameId, stageKey, normalizedName)` 唯一。
- 重建 baseline 迁移（开发期直接重刷，不写旧数据兼容）。
- `persistence/stages.ts`：`setStageAnchors` 改为只写区域的 `situation`（或整体写冻结字段但运行时只允许改 `situation`），新增 `setStageZones` 语义明确化；删除锚点改名/增删入口。
- `persistence/items.ts`：`deleteStageItemsByAnchor` 删除；按 `zone_key` 读取舞台道具的查询改名；布景仍按 `gate_key` 读取，`moveStageItemToActor` 继续拒绝 `scenery`。
- `create-game/stages.ts`：物化 `zones`（无 `look` / 无 `seq`）、按 `zone_key` 写舞台道具、为区域占身份行。
- `game-state.ts`：按 `zoneKey` / `gateKey` 分组道具；校验道具只能挂已声明区域或通路，区域不能出现 `scenery`，通路至多一件布景；删除 `anchor` 字段与 README 式旧命名。
- `game-ops/restore.ts`：快照 schema 的 `anchorSchema` 改为 `zoneSchema`（无 `look` / 无 `seq`）；恢复写 `stages.zones` 与 `stage_items.zone_key`；id 登记与最小序号统计同步。
- `game-ops/graph.ts`：图的舞台投影改用区域字段。

### 3. 内核与舞台仲裁

- `kernel/stage-anchor.ts` 改为 `kernel/stage-zone.ts`：`StageZoneState` = 身份（`id` / `key`）+ 冻结（`name`）+ 运行时（`situation?` / `items`）；更新 `kernel/state-partition.ts` 的分区检查。
- `kernel/actor-action.ts`：`StageAction` 删除 `add_anchor` / `remove_anchor` / `update_anchor`，新增 `update_zone`（`targetZoneKey` + 可选 `situation`）；更新解析与能力清单。
- `agents/stage-turn/anchors.ts` 改为 `zones.ts`：只计算 `situation` 更新；区域 key/name 从内容冻结，跳过名称重复校验；事件摘要只写区域更新。
- `agents/stage-turn/tools.ts`：删除三个锚点工具及 parser，新增 `update_zone` 工具契约（只改现状，name/key/items 不可改）。
- `agents/stage-turn/toolkit.ts`、`context.ts`、`prompt.ts`、`arbitrate.ts`、`effects.ts`、`plan-session.ts`：改用区域；工具能力只保留 `update_zone`；舞台提示词“可交互锚点”改为“区域”；`anchor_change` 事件改为 `zone_change`，事件文本按区域渲染。
- 删除 `MAX_STAGE_ANCHORS` 及其在 schema、agent、测试里的所有引用。

### 4. 行动、词缀与观察

- `kernel/actor-action.ts`：`PickupAction.targetAnchorKey` 改为 `targetZoneKey`；`UseAction` / `FitAction` 删除 `targetAnchorKey`，`fit` 只保留 `targetItemSeq`。
- `actions/pickup.ts`：按区域寻址与渲染，事件/反馈文案改为区域。
- `actions/use.ts`、`actions/fit.ts`：删除锚点目标分支；`use` 指向舞台时只可指舞台本身或 scenery，`fit` 只指 scenery。
- `actions/registry.ts`、`actions/types.ts`：候选列表从 anchors 改 zones，`use` / `fit` 目标枚举只留 scenery；`pickup` 枚举区域 key。
- `player/request.ts`、`player/turn.ts`、`cli/*/commands/player.ts`：`pickup` 请求参数与解析改为 `zone`；删除 `use` / `fit` 的 `anchor` 参数；错误文案改为区域。
- `lookup.ts`：按区域读取舞台道具的入参改名；删除锚点专属查询命名。
- `kernel/affixes.ts`、`agents/affixes/{prompt,run,tools}.ts`：`AffixTargetKind` 删除 `anchor`，`use` / `fit` 目标只留 scenery 等有效目标；词缀提示词与工具枚举同步。
- `kernel/observation-template.ts`、`observations/templated.ts`、`kernel/observation-text/*`：删除 `anchor` 引用与分支；`pickup` 观察的 `anchorName` / `targetAnchor` 改为区域命名。

### 5. 读侧、记忆与前端

- `stage-state/anchors.ts` 改为 `stage-state/zones.ts`：区域描述、道具候选与名称列表改区域。
- `client-view/anchors.ts` 改为 `client-view/zones.ts`；`ViewerAnchor` 改为 `ViewerZone`（`key` / `name` / `situation?` / `items`，无 `look`）；`ViewerAction.anchors` 改为 `zones`；舞台投影字段 `anchors` 改为 `zones`。
- `client-view/stage.ts`、`client-view/actions.ts`、`routes/schemas/*` 同步区域字段。
- `memory/prompts.ts`、`memory/stage-opening.ts`、`memory/state-note.ts`：开局基线、状态注记与提示词全部改区域；区域不再输出外观，只输出名字、现状与道具。
- Web：`AnchorCard` / `AnchorPanel` 改为区域卡 / 区域面板，移除立绘与外观展示，标签从“交互点”改为“区域”；`StageCanvas`、`stageView`、`useStageLayout`、`dropIntent`、`turnDraft`、`useSheets`、`stagePageProps` 等把锚点字段改为区域；`pickup` 草稿改传 `zone`。
- Admin：`StagePanel` 展示区域，不展示外观与立绘。
- mock：所有 fixture 的 anchors 改为 zones，去掉 look，补 situation，请求参数从 `anchor` 改为 `zone`。

### 6. 内容、种子与测试

- `seeds/dark-fantasy/*.ts`：锚点改为区域；删除全部锚点 `look`，按新语义重写：
  - 区域 `situation` 写当前状态；
  - 道具各自保留/补全 `look` 与 `description`；
  - 旧 look 中稳定的舞台描述并入 `environment` 或 `profile`；
  - 舞台 `actions` 里的锚点能力改为 `update_zone`。
- `test/test-world.ts` 与其它测试世界：锚点改区域，删除 look，保留/调整 situation 与道具。
- 测试重命名与改写：`stage-anchor-tools.test.ts` → 区域工具；`pickup-anchor.test.ts` → `pickup-zone.test.ts`；`stage-view.test.ts`、`stage-passage.test.ts`、`world-definition.test.ts`、`entity-identity-db.test.ts`、`snapshot-restore.test.ts`、`actor-view.test.ts`、`game-plan.test.ts`、`item-seq.ts`、`prompt-genericity.test.ts` 等全量跟进。
- Web / Admin 测试与 fixture 断言同步区域字段。

### 7. 文档

- `docs/terminology.md`：正名加入**区域** / `zone`；锚点移入废弃说法（若保留历史解释则注明替代关系）。
- `docs/stage.md`：锚点与通路章节改为区域与通路；区域无外观、无立绘、不可增删、只可 `update_zone`；身份路径与命名作用域。
- `docs/items.md`：舞台道具挂区域或通路布景；`pickup` 寻址与 `scenery` 边界。
- `docs/naming.md`：身份分层加入区域路径；协议引用去掉锚点，补区域寻址；名字作用域说明区域 name 按舞台局部唯一。
- `docs/state-model.md`、`docs/seed-authoring.md`、`docs/information-disclosure.md`、`docs/hand-card-use.md`、`docs/database.md`、`docs/agents.md`、`docs/turn-flow.md` 等相关表述同步。
- `docs/terminology.md` 与 `docs/README.md` 的“锚点”比喻用法按检查脚本结果处理。

### 8. 验证

- 重新生成 baseline 迁移与 API 契约：`pnpm db:generate`、`pnpm gen:api`（按实际脚本顺序）。
- `pnpm typecheck`、`pnpm lint`。
- 全量测试：`pnpm test:run`；重点覆盖区域身份、区域更新、pickup、use/fit 无锚点目标、快照恢复与前端区域渲染。
