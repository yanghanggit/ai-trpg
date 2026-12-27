# ItemBaseState 重构关注点（待决策）

现状：`ItemBaseState = ItemIdentity & ItemFrozenFields & ItemRuntimeFields`，六个大类子状态只靠 `kind` 判别，字段形状基本一致（仅 material 多 `source`）。以下只记观察到的特征，方案待定。

- 联合类型几乎是名义上的：六个子类除 `material.source` 外字段形状完全相同，`kind` 判别没有带来真正的字段收窄；`StatePartitionChecks` 里也因此专门为 `source` 开了 `| "source"` 的例外。
- 字段全大类携带、语义按大类生效：`maxTargets` 只对武器有意义、`appearsInAppearance` 只对饰品有意义、`source` 只对材料有意义，但状态形状里所有道具都带这些字段，靠默认零值与内容校验兜底。
- `kind` 同时属于冻结字段又跨组做判别：分区校验 `PartitionCoverage<ItemBaseState, ...>` 只覆盖 `ItemBaseState`，`ItemState` 的额外字段靠另一条 `KeyCheck` 手工放行。
- 命名撞车：`kernel/types.ts` 的 `ItemIdentity`（`id + seq`）、`persistence/item-identity.ts` 的 `ItemIdentity`（等价判定用的 `key`）、`item-state/locate.ts` 里的局部 `ItemIdentity`（`id/seq/key/name`）不是同一个概念。
- 三张同构表 + 字段清单重复：schema（`actor_items` / `drop_bag_items` / `stage_items`）、`toItemState`、`copyItemValues`、`restore` 的 `itemValues` 各写一遍字段清单，加字段要同步改多处。
- 投影入口不唯一：`inspect.ts` 从行重新 `toItemState`，而 `game-state.ts` 已投影过一次；`actions/wear.ts` 用结构化最小类型 `WearItem` 避免依赖完整 `ItemState`。
