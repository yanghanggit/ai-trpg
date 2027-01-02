# 动作手牌按来源实例化

客户端手牌从「一个动作能力一张牌」改成「每个道具授予的动作实例一张牌」；同一 kind 的多个来源各占一张牌，牌面直接显示来源与上限。

按顺序做：

1. **卡片身份**
   - `ViewerAction` 拆成来源行（或加稳定 `sourceKey` / `itemSeq`），`cardsOf` 的牌 id 从 `action:${kind}` 改为含来源（如 `action:${kind}:${itemSeq}`）。
   - `actionCardOf`、`StagePage` 的 `placedKinds`、`useSheets` 和 `ActionDialog` 按来源实例定位，不再按 kind 只找第一条。
2. **提交与草稿**
   - 点击动作牌提交时带上选中来源（模型工具 `itemSeq`、玩家请求 `item`）；同回合暂存、撤回与动作段锁定仍按 kind 归类。
   - 多来源时不允许缺省选第一条；唯一来源保持可省略。
3. **展示与测试**
   - 牌面/详情分别显示来源、类别与来源上限；`ActionsDialog` 是否合并展示另定。
   - 更新 mock fixtures、web 测试与快照，补：武器与饰品各提供 `strike` 时出现两张牌、分别提交命中各自词缀、单一来源仍一张牌。
