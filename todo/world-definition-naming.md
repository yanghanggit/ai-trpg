# World 定义层命名

`world-definition/` 导出的 `World` 是建局前的一整套内容模板（含 `stages` / `actors` / `passages` 等初始图），不是 `worlds` 行或 `WorldState`；运行时一侧才用 `world`。目录名可保留，要收的是类型名与跨层桥接处的变量名。

- 定名：内容层类型 `World` 换名，候选 `WorldDefinition`（与目录一致）或 `WorldContent`（与 `parseWorldContent` 一致）。
- 定约定：`world` 只指运行时世界实体；内容层变量写 `definition` / `worldDefinition`。
- 目录 `world-definition/` 保持不动。
- 机械更新 `world-definition/types.ts` 的导出与 13 个 import 文件（`create-game`、`content-pack`、`memory`、`entity-identity`、`play`、CLI、路由、测试）。
- 收窄 `memory/store.ts` 的 `createWorldMemory` 参数，去掉 `Pick<World, ...> & { id }` 的字面拼合。
- `create-game/` 内的模板参数与局部变量改叫 `definition`；运行时实例仍叫 `world` / `worldId`。
- 同步 `docs/terminology.md` 与 `docs/data-driven.md` 里的 `World` 指代。

待确认：

- 类型名选 `WorldDefinition` 还是 `WorldContent`。
- `Stage` / `Actor` 是否一并加 `Definition` 后缀，还是只改 `World`。
- 是否顺带改目录名（建议不改）。
