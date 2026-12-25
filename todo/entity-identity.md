# 实体定义身份（key / name）

重构全局名称机制：key 是机器面，name 是文本面，两者是同一份定义的两面；唯一性都要保证；推翻 `global_names` 一张表管所有类型，改为多张表分别管；道具不纳入。

## 现状

- 唯一一张 `global_names`（`apps/server/src/db/schema.ts`）按局管所有非道具类型：
  - PK `(game_id, normalized_name)`
  - UNIQUE `(game_id, kind, definition_key)`
  - 存 `kind`、`definition_key`（如 `status:drenched`）与 `entity_id`，同一份定义只能有一个名字。
- 收 `world` / `stage` / `actor` / `affix` / `statusEffect`；道具不入表，只与全局名互查遮蔽。
- key 没有全局表与数据库唯一约束：只在内容校验 `checkKeysUnique`（`world-definition/invariants.ts`）里按单个世界判重；`worlds.key` / `stages.key` / `actors.key` / 道具 key 都只是普通 `text` 列。
- 内容校验与建局断言共用 `name-integrity` 的 `collectWorldNameEntries` / `collectGameNameEntries` / `auditEntityNames`；运行时只有状态效果走 `claimGlobalName`。

## 目标

1. 每份定义同时有 key 与 name，两者一起被管理，唯一性都可验证。
2. 每类实体有自己的表负责身份，不共用 `global_names` 这类多态注册表，不再用 `kind` / `definition_key` 字符串前缀拼身份。
3. 道具不在管理范围内。
4. 名字比对口径沿用 NFKC + trim（不折叠大小写与标点）；key 沿用现有小写 slug 规则（`kernel/definition-key.ts`）。
5. 开发期形状直接重建 baseline（`drizzle/0000_baseline.sql`），不写增量迁移。

## 提议设计

### 表

非道具五类各一张定义身份表（都在局内，带 `game_id`，随局级联删除）：

| 表 | 定义 | 唯一约束 |
| --- | --- | --- |
| `world_identities` | 世界 | `(game_id, key)`、`(game_id, normalized_name)` |
| `stage_identities` | 舞台 | `(game_id, key)`、`(game_id, normalized_name)` |
| `actor_identities` | 角色 | `(game_id, key)`、`(game_id, normalized_name)` |
| `affix_identities` | 词缀 | `(game_id, key)`、`(game_id, normalized_name)` |
| `status_effect_identities` | 状态效果 | `(game_id, key)`、`(game_id, normalized_name)` |

每张表至少存：`game_id`、`key`、`name`、`normalized_name`、可选 `entity_id`（或所属实体 id）、`created_at`。
`key` 与 `name` 按同一份定义成对存在；同一行即一份定义，行内不允许只改其中一面造成漂移。

### 唯一性与跨类型冲突

- 单类型内部：由两张唯一约束直接兜底（key 与 name 各自唯一）。
- 跨类型（world / stage / actor / affix / statusEffect 共用一个定义空间）：多张表无法用单个唯一索引表达，写入时在同一事务里先拿局内锁，再查五张表占名；建局与内容校验用同一份审计逻辑。若希望数据库层也声明式兜底，再用触发器检查其余表。
- 道具：
  - 不进入五张表，也不做数据库行级登记。
  - 道具自身的 key / name 仍由内容校验保证同一世界内按定义唯一。
  - **待确认**：是否保留「道具名不得遮蔽全局名、全局名不得遮蔽道具名」的互查（现状保留，只是不占表）。

### 代码边界

- 删除 `global_names` 与 `GlobalNameKind` / `definitionKey: "status:xxx"` 这套拼接；`name-integrity` 保留通用的 name 比对、审计与报错文案，占名下沉为每类各自的读写函数。
- 建局写入五张身份表；`createGame` 的 `assertGameNamesUnique` 改成逐表写身份并保留跨类型审计。
- 运行时状态效果占名改走 `status_effect_identities`，按 `(gameId, key)` 找定义、按 name 判冲突。
- `check-names` 脚本与测试改为按表/按类型报告；内容层 key 与 name 判重口径不变。

## 待确认

1. 跨类型是否继续共用一个唯一空间（五类之间 key 与 name 都不得互相重名）？提议保留。
2. 世界 / 舞台 / 角色是否也要独立身份表，还是复用 `worlds` / `stages` / `actors` 本体行加唯一约束，只给词缀与状态效果新建定义表？提议先按上表做五张独立身份表，路径最对称，也避免把归一化名字塞回业务行。
3. 道具是否保留与全局名的双向遮蔽检查，还是完全不参与任何全局判重？提议只保留检查、不占表。
4. 名字归一化是否继续 NFKC + trim、不做大小写折叠？提议保持。
5. 定义是否仍不允许改名（同一 `(gameId, key)` 只能对应一个 name）？提议保持。

确认后再动代码；实施顺序：schema + baseline → 身份读写模块与跨类型锁 → 建局与状态效果入口 → 内容校验/审计/脚本/测试 → 文档（`docs/naming.md`、`docs/database.md`、`docs/items.md`）。
