# ItemBaseState 重构关注点（待决策）

- 三张同构表 + 字段清单重复：schema（`actor_items` / `drop_bag_items` / `stage_items`）、`toItemState`、`copyItemValues`、`create-game/item-row.ts`、`restore` 的 `itemValues` 各写一遍字段清单，加字段要同步改多处。
- 投影入口不唯一：`inspect.ts` 从行重新 `toItemState`，而 `game-state.ts` 已投影过一次；归一入口收敛后可复用（`actions/wear.ts` 的最小结构类型 `WearItem` 保留）。
