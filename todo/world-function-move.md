# `world-function.ts` 归位

`game/world-function.ts` 只被四个 `agents/*/prompt.ts` 调用，是「按职能取开局宪法」的共享读取器，不属于 `game/` 根；`docs/agents.md` 的 `game/` 根清单也没列它。`agents/` 根已有 `loop-defaults.ts` / `step-progress.ts` 两个共享辅助文件，放这里一致。

- 移到 `apps/server/src/game/agents/world-function.ts`，文件名与导出不变。
- 更新 `compact` / `affixes` / `dialogue-audit` / `story` 四个 `prompt.ts` 与 `test/world-function.test.ts` 的 import。
- 不改函数名、错误文案与行为；`docs/agents.md` 无需新增概念。

待确认：

- 是否与 `todo/world-definition-naming.md` 同批做（建议同批，纯路径迁移、无行为变化）。
