# 世界职能的归属与重名

`agents/` 的五个世界职能（`affixes` / `recap` / `compact` / `dialogue-audit` / `status-effect-settlement`）与 `seeds/world-functions/` 一一对应；下面是核对时留下、还没改的几处。

## 待确认

- `dialogue-audit` 的平台级禁令写了两遍：`src/game/agents/dialogue-audit/prompt.ts` 的 `prohibited` 类别描述与 `seeds/world-functions/dialogue-audit.ts` 各一份。按 `docs/data-driven.md:34` 应只留代码里的那一份，seeds 只留「以世界前提为准」的口径；确认后删 seeds 里的复述。
- `Script.functionSpecs` 覆盖点：目前只有 `seeds/assemble.ts` 使用，四个剧本都没覆盖。确认是保留（预留按剧本覆盖口径）还是连类型一起删。
- `test/test-world.ts` 抄了一份 `renderFunctionPrompt` 的排版（`TEST_WORLD_FUNCTIONS` + `renderTestFunctionPrompts`）。改成直接调 `renderFunctionPrompts`，排版只留一处。
- 建局断言 `src/game/world-definition/invariants.ts` 的 `checkFunctionPrompts` 只验四段标记在不在，验不出「口径与题材无关」。确认是否再补一条（口径里不得出现当前 seed 的专名，可复用现成的专名扫描）。
