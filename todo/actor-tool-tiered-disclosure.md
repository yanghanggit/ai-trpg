# actor 工具分层披露（look_stage / get_self 重构）

分支 `feat/actor-tool-tiered-disclosure`。目标：push 只放决定性事实与索引，细节下沉到 pull 工具，做到「合法性与指认依赖索引，细节只影响选择质量」。

## 已定的判据

- 每个事实只有一个归属层；索引可以摘要细节，不重复细节正文。
- 合法性只依赖索引：动作校验需要的（目标序号、道具序号、槽位、类别）push 必须给到。
- 层级由「体积是否有界 × 使用频率」决定；无界列表（背包、挂载道具、掉落背包）才下沉。
- 只做两层：**push = 索引层**，`look_stage` / `get_self` = 细节层。不做「一级 look_stage 工具」——规划期 state 是快照，它只会是回声。
- 推理轮次是预算不是分层单位：模型可在同一次回复里并发调多个查询工具；默认迭代次数从 4 提到 5 起步。

## 字段归属

### push（`renderActorTurnInput` 的环境段）

- 保留：时间、舞台名与序号、脱敏 environment 散文、自己一行状态（HP/上限、力量、敏捷、效果名，补上存活/隐匿）、名单（目标序号、称呼、已死标记、可见穿戴）、区域/通路名称与 key 与现状、可作用对象、可移动至、记得封着、可传送。
- 改为索引：舞台挂载项只留 `名称（道具序号 N，种类）`，去掉详情括号；尸体掉落背包列出物品索引行（要有序号，`loot` 靠它指认），去掉详情。

### `look_stage`（细节层，零参）

- 展开当前舞台索引里的细节：观测类道具的完整 `describeItemBrief`、布景说明、区域/通路现状、尸体掉落背包物品详情。
- 不收舞台名参数（同现有注释）；暂不定点参数。

### `get_self`（细节层，零参）

- 外观全文、结算读数（HP/上限、力量、敏捷、伤害、格挡、效果展开说明）、穿戴明细、自身物品索引行。
- 自身物品索引行 = 名称、道具序号、种类、count、已穿戴 + `description`（功能描述）+ 数值与可用动作（伤害/格挡、装备后可用、携带即可用）；**不含 `look` 纯外观文本**。
- 观测类道具索引行 = 名称、道具序号、种类（尸体掉落背包再加 count）；描写与功能全留给 `look_stage`。
- 单一来源：`item-state/describe.ts` 增 `describeItemIndexOwn` / `describeItemIndexObserved`，细节继续用 `describeItemBrief`，三者共享底层投影。

## 暂不做：第三层（登记触发条件）

触发指标：`look_stage` 单次输出过长（挂载项很多）；自身物品索引过长；trace 显示模型看完索引仍缺字段。触发后按序考虑：

1. `look_self_item(itemSeq)`：enum 取自 `context.ownItems`，返回单件完整行（含 `look`）。
2. 舞台定点展开（按 `zoneKey` / `gateKey` / `itemSeq`，单轴单参数，需要时拆小工具，不塞进一个混合参数）。
3. `look_actor(targetSignatureSeq)`：在场者可见细节（外观、可见穿戴、存活、掉落背包索引）；不暴露原背包（那是 `inspect` 的领地）。

第三层一律「单轴参数 + enum 取自本回合可见范围 + 返回上级索引没给的字段」，builder 名须符合 `test/tool-naming.test.ts` 的机械推导（注意别与动作工具 `inspect` 重名；`look_stage` 与 world-turn 同名由角色前缀区分）。

## 待办

- push 渲染改索引：`prompt.ts` 的名单/区域/通路/掉落背包行，去掉细节正文。
- `look_stage` 改细节层：`describeStageForActor` 展开被 push 砍掉的字段，与 push 共用 `observed-stage.ts` 的单一来源。
- `get_self` 改细节层：新增 `describeItemIndexOwn` / `describeItemIndexObserved`，`describeSelf` 用索引行并保留功能描述。
- push 自己一行状态补存活/隐匿，与 `get_self` 口径对齐。
- `DEFAULT_ACTOR_MAX_ITERATIONS` 4 → 5；任务提示词第 1 步写明「索引里有的都可以查，细节可在同一次回复里一起查」。
- 工具描述写清「索引在哪、细节从哪查」（契约归工具描述）；`ACTOR_LOOKUP_TOOL_NAMES` 按「看现场 / 看自己」重排并同步提示词。
- 更新守卫测试：`actor-turn-prompt.test.ts`、`game-slice.test.ts`、`recognition.test.ts`；新增 guard：索引与细节的并集覆盖全部字段、push 不出现细节正文。
- 改 `docs/agents.md`「工具构造 / 任务提示词分工」补分层判据（先按 `.pi/skills/` 流程改术语再改文案）。
- 用 trace 验证两件事：模型是否跳过细节层直接按索引行动；是否每回合必查 `look_stage`（砍过头）。
- 完成后删掉已完成条目，并从 `todo/README.md` 撤表。
