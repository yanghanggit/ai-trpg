# World 定义层命名

核心约束（设计前提，不违背）：

- 裸名 = 内容定义：`Actor` / `Stage` / `World` / `Item`。
- `*State` = 运行时状态：`ActorState` / `StageState` / `WorldState` / `ItemState`。
- `*Row` = 数据库行：`WorldRow` / `StageRow` / `ActorRow` / `ItemRow`。
- 定义类型不加 `Definition` 后缀。

据此 `World` 类型与 `world-definition/` 目录都保留：`world-definition` 是定义层模块（含世界及初始舞台、角色、道具、通道），`World` 就是它的定义类型，不是 `worlds` 行。`RouteWorld` / `ViewerKnownWorld` / `GameGraphWorld` 是运行时世界的读模型，保持不动。要收的是违反三元组的名字与混用定义/实例的地方：

- `ItemDefinition` → `Item`；同步 `world-definition/types.ts`、`create-game/item-row.ts`、`entity-identity/content.ts` 与 `docs/data-driven.md`。
- `persistence/items.ts` 内的私有 `ItemDefinition` 一并改名（如 `ExistingItemRow`），避免与定义层继续同名。
- `StageAnchorDefinition` → `StageAnchor`（与 `StageAnchorState` 成对）。
- `SkillDefinition` → `Skill`；同步 `docs/items.md` 的锚点。
- `StageOpeningBriefingEntryInput` → `StageOpeningBriefingEntry`（内容定义记录，不是调用入参；`Input` 留给调用输入）。
- `memory/store.ts` 的 `createWorldMemory` 参数去掉 `Pick<World, ...> & { id: string }` 的字面拼合，收窄为 `{ id: string; name: string }`；调用方改传 `worldId` 与 `world.name`。
- `docs/terminology.md` 的「容器」段补上「裸名 / `*Row` / `*State`」三元组约束，并同步相关标识符锚点。
