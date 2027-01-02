# 动作授予源非唯一

把动作能力（`ActionKind`）与动作授予者（`ActionGrant`）解耦：同一 kind 可有多件道具授予，执行时选定一件，不再默认唯一来源或取第一条。

按顺序做：

1. **授予层**
   - `item-state/slots.ts` 统一 `ActionGrant`（kind、槽位/持有、`itemId`、`itemSeq`、上限），新增按 kind 取 grant 与按 `itemSeq` 选 grant 的入口。
   - `actorTurnContext` 与 `resolveActionSources` 保留完整 grants；`allowedActionKinds` 只作派生的能力视图。
   - `CARRIED_ACTIONS_BY_ITEM_KIND` 允许 `accessory` 授予 `strike` / `cleave`；补内容校验与测试：武器与饰品同时提供 `strike`、一件饰品同时提供 `strike` + `cleave`。

2. **动作与结算**
   - `StrikeAction` / `CleaveAction` 增加可选 `itemSeq`；工具解析、玩家入口 `player/request.ts`、CLI 同步。
   - `resolveStrike` / `resolveCleave` 按 grant 选道具，删掉 `equipment.weapon` 与 `grantOf` 取第一条的假设；选中的道具决定数值、词缀、`maxTargets` 与 `affixFollowUp`。
   - 未传 `itemSeq` 时：恰好一个来源沿用；多个来源明确拒绝，不静默取第一条。
   - `use` / `fit` 共用同一套 grant 选择与校验。

3. **工具**
   - 保持一个 kind 一个工具名，不改 `agent-loop` 契约，不给 `ToolDefinition` 加私有字段。
   - `strike` / `cleave` 工具加入来源候选 `itemSeq`：单一来源可省略并在描述写出来源，多来源必填；`cleave` 的 schema 上限取候选最大值，结算按选中道具复核。

4. **客户端与测试**
   - `ViewerAction.source` 改为多来源（或同时保留兼容字段）；`sourceOf` 不再取第一条；上限按来源展示。
   - 同步 API schema、web 组件、mock 与测试；补多来源选择、歧义拒绝、单来源兼容用例。

5. **文档**
   - 更新 `docs/items.md`、`docs/affixes.md`、`docs/actor-actions-memory.md` 中“武器槽授予 `strike` / `cleave`”与来源唯一性的表述。

边界与待定：

- 同一 `ActionKind` 的多来源必须共享同一调用契约（目标域、参数形状、必填与可选字段）；某个来源需要不同目标域或参数形状时，拆成新的 `ActionKind`，不做 grant 级 schema。本项只覆盖目标形状一致的来源（现有 `strike` / `cleave` / `use` / `fit`）。
- 同时穿戴两把武器需要改 `EquipmentSlots` 单槽单序号模型，与授予源非唯一分开处理。
- 玩家请求字段沿用 `item`、模型工具沿用 `itemSeq`，落地前确认两处命名。
