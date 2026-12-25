# 道具身份与写入（以掉落为第一个切入口）

## 已定原则

- **实例身份 = `seq`**：一局内指认一份道具用它。跨 `items` / `stage_items` 搬运时保持不变，也适合 agent 发起时使用。`id` 只是行 id；归属、位置、数量、名字都不参与实例身份。
- **是不是同一个道具 = `key`**：`key` 是道具定义身份，`name` 与它同层（机器 key / 展示名）。同一作用域里 `key` 相同就是同一道具；可堆叠大类（`consumable` / `material`）重复则并入已有行堆叠，不可堆叠大类（装备与 `valuable`）同作用域不得重复；`key` 不同就是不同道具，字段相近也各自成行。`name`、`description`、`stats`、`maxTargets`、`appearsInAppearance`、`affixes`、`actions` 都是这个 key 的定义内容，同 key 时不覆盖已有行。
- **`source`**：只是「这件东西来自谁」的来源标签，不参与身份判定；可堆叠道具合并时只累加 `count`，不改已有行的 `source`，新建行才写当前来源者。
- **名字不是地址**：名字与 `key` 是同一份定义的两套标识（`key` 是机器名，名字是展示字面值），都按定义唯一；同一份定义的实例共用二者、靠 `seq` 区分。玩家和 agent 的输入一律用 `seq` 指认道具。

## 落地步骤

1. **掉落作为第一个调用方**：
   - `drop_materials` 工具加 `key` 字段，由 LLM 生成；`MaterialDrop` 改为普通 item 草稿，统一走新写入入口，`writeItemsToActor` 删掉同名匹配与 `skipped`。
   - 运行时生成的 `key` 与名字都不得与已有道具定义重复。
   - 材料可堆叠，重 key 即重复，直接堆叠。
   - 补测试：同 key 不同字段/来源堆叠、不同 key 不同名并存。
   - 更新 `docs/items.md` 掉落一节。

范围外：全局名字注册表与道具名的关系、`source` 的多值/逐份存储。

入口：`apps/server/src/game/persistence/items.ts`、`game/agents/drop/`、`game-ops/deaths/task.ts`。
