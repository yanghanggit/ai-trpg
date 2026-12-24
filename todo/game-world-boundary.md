# 局与世界边界的文档与命名收口

分界本身（`games` 聚合根 ⊃ 一处 `worlds` 行）在代码里已成立，这里只收口措辞与命名。逐项如下，待确认后再改：

## 文档

- `docs/data-driven.md:9`：「一个 `World` 就是一局故事的世界」→ 明确内容层 `World` 是定义（剧本/模板），一局把一份 `World` 物化成运行时世界；同一份 `World` 可建多局。
- `docs/data-driven.md:17`：「框架只校验它确实带上了这一局的设定与规则」→ `assembleWorld()` 发生在内容层，改成「这个世界 / 这份剧本」。
- `docs/terminology.md`：在「分层」或「四个实体」处补一句显式区分——内容层 `World` 是定义（剧本/模板，随内容包发布），运行时「世界」是某一局里的内容实例（`worlds` 行，一局恰好一个）；文档中「世界宪法 / 世界职能 / 世界知识」用内容层语义，「world memory / world 裁决 / worlds 行」用运行时语义。
- `docs/database.md:9`：小节标题「对局」→「局」；同页 `:22`「事件流随对局线性增长」→「随局线性增长」（代码注释 `game/client-view/types.ts:223`、`game/kernel/types.ts:1002` 同词一并改）。
- `docs/naming.md:16,20`：在生命周期表与锚点段补明——运行时 `add_anchor` 的 key 作用域是「该局该舞台内唯一」，不是局内唯一；`snapshot-restore` 复制整局状态时会把它带进新局，但这不是 key 本身跨局。
- `docs/naming.md:49`：「世界名只在控制面使用」与实现冲突——`game/memory/prompts.ts:138-140` 把 `worldName` 写进 world system prompt，`game/agents/world-turn/prompt.ts:55` 用 `state.world.name`。按实现改文档为「世界名不作游戏内引用，只用于控制面展示与 world 自身提示词标题」。

## 代码命名 / 文案

- 快照目录 `var/worlds/<user>/<game>/<id>/` 实际按局归档，与「局 / 世界」分界相反：
  - 改 `apps/server/src/debug/snapshot.ts:5,142` 的目录名与注释（候选 `var/games` 或 `var/snapshots`，倾向 `var/snapshots`，与故事总结 `var/stories` 并列）；
  - 同步 `apps/server/src/game-ops/artifacts.ts:2`、`apps/server/src/routes/games.ts:845` 描述、`scripts/clean-dev.ts:29`（`description` 现为「世界快照」）、重新生成 `packages/api-client/src/schema.d.ts`；
  - 旧快照目录不迁移，开发期清空 `var/` 即可（如需保留旧目录读取兼容，另行确认）。
- 前端建局入口文案（`apps/web/src/pages/entry/NewGamePage.tsx:44,82`）：「创建世界并开始 / 创建一条属于自己的世界时间线」→「创建新局并开始 / 选择内容包，开一局属于自己的故事」；同步改相关测试与 mock 文案（`EntryContainer.test.tsx`、`EntryPages.test.tsx`、`mockPages.test.tsx`、`mock/pages/entry.tsx`）。
- 注释中「世界（剧本）名」混用内容与运行时两层（`game/persistence/games.ts:58`、`game-ops/games.ts:21`）→ 改为「运行时世界名，建局时取自内容模板 `worldName`；这一局用的是哪套内容」。

## 不动的项

- `worlds` / `World` / `WorldState` 等标识符、表名、字段名不改：代码层已清楚分开。
- 快照恢复逻辑不改：重映射 id、保留 key、放弃源局的行为正确。
