# 冻结锚点 look 与新增 situation

状态：待确认（确认后实施）

分支：`feat/freeze-anchor-look`

## 目标

`anchor.look` 初始化或创建后冻结，不再被 `update_anchor` 改写，作为立绘的稳定源。锚点此刻的变化性文本放进新字段 `situation`（中文「锚点现状」，渲染标签「现状」）；`description` 保持「长期成立的稳定事实」旧语义，`item.look` / `item.description` 与锚点 `look` / `description` 的文本规则继续保持同形。

## 字段与更新规则

- `anchor.look`：外观，创建即冻结；写入口只有内容层初始定义、运行时 `add_anchor`、快照恢复。
- `anchor.description`：描述，稳定事实，不复述 look。
- `anchor.situation`：现状，此刻可变的状态与变化，不复述 look。
- `environment`：舞台宏观现象，仍由舞台回合整段覆盖。

两种候选更新口径：

| 口径 | 规则 | 取舍 |
| --- | --- | --- |
| A（推荐）完整快照 | `name` 必填；`description` / `situation` 省略或空串即无文本（清空） | 与现有 `update_anchor` 和 `submit_environment` 的完整快照口径一致，只有一条规则；模型须一次提交锚点完整文本 |
| B 补丁式 | 省略不改，空串清空 | 省 token、不怕误清空；但同类字段两套省略语义，与 description 现状不一致 |

计划按口径 A 写；若确认改为 B，只需调整 `parseUpdateAnchor` 与 `computeAnchorChange` 的 description / situation 处理，其余不变。

- `update_anchor` 不再有 `look` 参数；实现中永远保留 `target.look` 原值。
- `add_anchor` 仍必须给 `look`，`description` / `situation` 可选；创建出的 look 同样冻结。
- 内容层不新增 `situation` 字段（运行时状态，初值为空）；种子只写 `look` / `description`。
- `situation` 与 name / look / description 走同一套单行非空校验与舞台面守卫（拒绝角色名与未打通舞台名）。
- 渲染顺序：外观 → 现状 → 描述；为空不渲染该行。
- 立绘按 `anchor.id` / `seq` 索引，避免 `remove_anchor` + `add_anchor` 复用 key 造成误解；移除后重建视为新实体。

## 代码改动

- [ ] `apps/server/src/game/kernel/stage-anchor.ts`：拆出 `StageAnchorFrozenFields { look }`，运行时组加 `situation`，更新注释。
- [ ] `apps/server/src/game/kernel/state-partition.ts`：锚点三组覆盖与互斥的编译期断言。
- [ ] `apps/server/src/game/kernel/actor-action.ts`：`StageAction` 的 `update_anchor` 去掉 `look`、加 `situation`；`add_anchor` 加可选 `situation`。
- [ ] `apps/server/src/game/agents/stage-turn/tools.ts`：update 工具 schema 去掉 `look`、加 `situation`；解析函数同步；add 支持可选 `situation`。
- [ ] `apps/server/src/game/agents/stage-turn/anchors.ts`：`StoredAnchor` 加 `situation`；update 分支保留 look；校验并渲染 situation。
- [ ] `apps/server/src/game/agents/stage-turn/prompt.ts`：改写锚点与通道口规则（look 冻结、description 稳定、situation 写变化、宏观变化走 environment）。
- [ ] `apps/server/src/game/agents/stage-turn/arbitrate.ts`：锚点映射补 situation；更新通道口拒绝文案。
- [ ] `apps/server/src/db/schema.ts`：`stages.anchors` JSON 类型加 `situation`。
- [ ] `apps/server/src/game/game-state.ts`：锚点装配带出 `situation`。
- [ ] `apps/server/src/game/persistence/stages.ts`：`setStageAnchors` 入参类型加 `situation`。
- [ ] `apps/server/src/game-ops/restore.ts`：锚点快照 schema 与恢复写入加可选 `situation`。
- [ ] `apps/server/src/game-ops/graph.ts`、`apps/server/src/routes/schemas/graph.ts`：图投影加可选 `situation`。
- [ ] `apps/server/src/game/stage-state/describe.ts`：锚点渲染「现状」行。
- [ ] `apps/server/src/game/memory/prompts.ts`：开局基线渲染支持 situation。
- [ ] `apps/server/src/game/client-view/{types,project}.ts`、`apps/server/src/routes/schemas/client-view.ts`：ViewerAnchor 加可选 situation。
- [ ] `apps/web/src/pages/game/panels/AnchorPanel.tsx`、`apps/admin/src/pages/game/graph/StagePanel.tsx`：渲染「现状」。
- [ ] 运行 `pnpm gen:api` 更新 `packages/api-client/src/schema.d.ts`。

## 测试

- [ ] `apps/server/test/stage-anchor-tools.test.ts`：update 调用不再带 look；断言 look / id / seq / key 不变，name / description / situation 更新；补原始参数夹带 look 也不生效的用例；事件文本断言「现状」。
- [ ] `apps/server/test/snapshot-restore.test.ts`：situation 往返保留与投影比对。
- [ ] `game-plan` / `stage-passage` / `stage-view` / `appearance` 等渲染断言按需补「现状」。
- [ ] `stage-trigger.test.ts` 不受影响：pickup 仍默认需要舞台回合，可在该回合更新 situation。

## 文档

- [ ] `docs/stage.md`：锚点与连通性、通道口规则。
- [ ] `docs/state-model.md`：锚点拆出冻结组与运行时组。
- [ ] `docs/appearance.md`：锚点 look 改为冻结。
- [ ] `docs/items.md`：补锚点另有 situation、归舞台。
- [ ] `docs/terminology.md`：改「锚点样貌」口径，新增「锚点现状」（`situation`）。
- [ ] `docs/seed-authoring.md`：种子只写 look / description。
- [ ] 按 `docs-writing` / `engine-terms` 跑对应检查脚本。

## 验证

`pnpm typecheck`、`pnpm lint`、`pnpm --filter @ai-trpg/server test:changed`（及涉及 db/web/admin 的用例），文档脚本按技能说明执行。

## 待确认

1. `description` / `situation` 更新口径：选 A 完整快照（推荐）还是 B 补丁式。
2. `add_anchor` 是否允许可选 `situation`（计划允许）。
3. 立绘索引按 `anchor.id` / `seq`（计划采用）。
