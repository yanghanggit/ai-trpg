# 世界职能的归属与重名

`agents/` 的五个世界职能（`affixes` / `recap` / `compact` / `dialogue-audit` / `status-effect-settlement`）与 `seeds/world-functions/` 一一对应；下面是核对时留下、还没改的几处。

## 待确认

- `Script.functionSpecs` 覆盖点：目前只有 `seeds/assemble.ts` 使用，四个剧本都没覆盖。确认是保留（预留按剧本覆盖口径）还是连类型一起删。
- `test/test-world.ts` 抄了一份 `renderFunctionPrompt` 的排版（`TEST_WORLD_FUNCTIONS` + `renderTestFunctionPrompts`）。改成直接调 `renderFunctionPrompts`，排版只留一处。
- 建局断言 `src/game/world-definition/invariants.ts` 的 `checkFunctionPrompts` 只验四段标记在不在，验不出「口径与题材无关」。确认是否再补一条（口径里不得出现当前 seed 的专名，可复用现成的专名扫描）。
