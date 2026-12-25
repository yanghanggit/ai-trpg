# 道具身份与写入（以掉落为第一个切入口）

## 已定原则

- **实例身份 = `seq`**：一局内指认一份道具用它。跨 `items` / `stage_items` 搬运时保持不变，也适合 agent 发起时使用。`id` 只是行 id；归属、位置、数量、名字都不参与实例身份。
- **是不是同一个道具 = `key`**：`key` 是道具定义身份，`name` 与它同层（机器 key / 展示名）。同一作用域里 `key` 相同就是同一道具，重复则并入已有行堆叠；`key` 不同就是不同道具，即使名字或字段相同也各自成行。`name`、`description`、`stats`、`maxTargets`、`appearsInAppearance`、`affixes`、`actions` 都是这个 key 的定义内容，同 key 时不覆盖已有行。
- **`source`**：只是「这件东西来自谁」的来源标签，不参与身份判定；合并时只累加 `count`，不改已有行的 `source`，新建行才写当前来源者。
- **名字不是地址**：名字只是展示内容，同作用域允许重名；玩家和 agent 的输入一律用 `seq` 指认道具。

## 落地步骤

1. **写入与搬运**：按 `key` 在同作用域内查找合并或新建，不再按 `(owner, name)` 找行；同名异 key、同名非材料都并存，不再静默跳过。`items_actor_name_unique` / `stage_items_stage_anchor_name_unique` 去掉。
2. **寻址改用 `seq`**：穿戴索引 `equipment.*`、按名解析、动作里的 `itemName`、玩家输入端全部改用 `seq`。道具侧不再查全局名表（`findGlobalNameConflict` 从道具写入移除；全局命名体系另行处理）。
3. **掉落作为第一个调用方**：
   - `drop_materials` 工具加 `key` 字段，由 LLM 生成；`MaterialDrop` 改为普通 item 草稿，统一走新写入入口，`addActorMaterials` 删掉同名匹配与 `skipped`。
   - 重 key 即重复，直接堆叠。
   - 补测试：同 key 合并、同 key 不同字段/来源堆叠、异 key 同名并存、同名非材料道具并存、穿戴与输入按 `seq`。
   - 更新 `docs/items.md` 掉落一节。

范围外：全局名字注册表与道具名的关系、`source` 的多值/逐份存储。

入口：`apps/server/src/game/persistence/items.ts`、`db/schema.ts`、`game/item-state/`、`game/agents/drop/`、`game-ops/deaths/task.ts`。
