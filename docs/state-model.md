# 状态模型

> 内容定义建局时读一次，数据库行是唯一真相，状态类型是从行与侧表装配的当前读模型；三者不是同一形状。

## 字段分区

`ActorState`、`WorldState`、`StageState`、`ItemState`、`StagePassageState`、`StageZoneState` 与 `StageGateState` 的字段按归属与可变性分组：实例身份、诞生或建局时冻结的内容、运行时状态。分组由类型承载，穷尽且互斥由 `StatePartitionChecks` 编译期守住；新增字段先入组，不能裸加在状态类型上。

- 冻结内容来自内容定义或创建草稿，实体诞生后不回写；内容改了不回改已建的局或已有实体。区域 `key` / `name` 建局冻结，只有 `situation` 归运行时状态并由 `update_zone` 整段覆盖（不设实体序号，`id` 用于身份行与快照恢复）；通路 `key` 建局冻结，`name` / `situation` 归运行时状态，可选布景属于道具状态（文本冻结、不可转移）。
- 运行时状态由具名持久化原语写，状态类型只是当前快照：有的落在本行，有的从侧表装配；内容给的初值只是种子，落库后以行为唯一真相。
- 状态类型是只读读模型，不是可写聚合；不改水合后的对象。

派生与账本形状不套分区：`ConnectionState` 由通道派生，`StageVisitState` 是认知账本，`ActionOrderState` / `CorpseTaskState` / `GameState` 是快照、账或读写模型，`SignatureState` / `AppearanceState` / `ConditionState` / `MessageState` 是单层行或不可变快照。

## 运行时字段的登记

新增运行时字段要同时交代：写入口、存储位置、是否进快照与恢复、是否进客户端与管理端投影、是否参与观察渲染与信息披露、是否进结算快照及取动作前值还是当时值。任一项没有归属，状态就会在快照边界之后漂移。

- 不进状态类型的运行时事实各有归属：位置归 `stage.actors`，死亡宣布簿记留在行与结算快照，记忆、称呼、到访、控制权与顺位各有读模型或表。
- 派生读数现算（终值读数、可用动作、感知名单），只有某次动作必须冻结的事实才进快照；装配时派生的结构投影（如 `connections`）随状态生成，不落库。
- 当前值不携带来源：`concealed` 只表示此刻是否隐匿；未来若由装备或状态效果赋予隐匿，来源与回收另建模。

→ 参见：[数据驱动](data-driven.md)、[信息披露](information-disclosure.md)、[属性与终值](attributes.md)
