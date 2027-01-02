# 动作能力目录收口

目标：`game/actions/` 收齐全部游戏级动作能力；`xx-turn` 只留 context、prompt、plan-session、loop 与事务编排。事件动作 `drop` 无计划无工具，只在目录登记，实现仍留 `agents/drop/`。

## 目标结构

- `actions/` 根：目录、执行阶段、可用性判定、词缀触发、动作工具名。
- `actions/actor/`：现有角色动作实现、registry 与仅角色用的辅助（types、item-action、wear、item-targets、tags 等）。
- `actions/stage/`：六个舞台动作的逐 kind 契约与落账原语；`stage-turn/arbitrate.ts` 只保留整份计划的跨动作校验、事务与时钟推进。
- `actions/world/`：`notify_stage` 的契约与落账原语；`world-turn` 只留读舞台、终结与计划本子。
- `xx-turn` 的 `finish_*` / `look_stage` 等非动作工具留在各自 agent。

## 步骤

- 收紧可用性判定：加按 (kind, phase, declared) 的谓词，替换三处 `actionsInPhase(...).includes(...)`。
- 补 `world-turn/context.ts`：产出阶段过滤后的 `allowed`，prompt、turn、arbitrate 共用；`stage-turn/arbitrate.ts` 复用同一判定，不各自过滤。
- 迁 actor 动作到 `actions/actor/`（原地移动、更新 import 与测试，行为不变）。
- 迁 stage 动作到 `actions/stage/`：逐 kind 移工具构造、解析与 `effects.ts` 的落账分支、`zones.ts` / `gates.ts` 的变更计算；`toolkit.ts` 的装配表随之收口。
- 迁 world 动作到 `actions/world/`：`notify_stage` 的工具、解析与落账原语。
- 统一动作工具名表：动作工具名归 `actions/`，终结与查询工具名留各自 agent；更新 `prompt-sites.ts` 的 `tools` 指向与 `tool-names` 测试。
- 更新 `docs/action-classes.md` 的「实现归属」与引用路径，补各规划阶段只暴露本阶段动作的回归用例。
- 全量验证：`server typecheck`、`test:run`、`lint`、`check-docs`、`check-terms`、`lint:md`。
