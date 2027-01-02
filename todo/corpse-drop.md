# 尸体掉落重写：死亡计划与 drop_materials 动作

分支：`feat/rewrite-corpse-drop`。方向已定：`drop` 不再是旁路代理，而是死亡阶段的正式动作；死亡时由死者跑一次死亡计划，计划内执行死亡阶段动作。只有角色 `actions` 里声明了 `drop_materials` 才跑死亡计划。

## 要做的设计

- **阶段与命名**：`ActionPhase` 的 `"event"` 改为 `"death"`（不叫 `"death-turn"`：死亡计划不是回合，不推回合时刻、不写回合账与行动事实，也避免撞术语「死亡回合」）。动作 kind 由 `drop` 改为 `drop_materials`，与工具名一致；`EventActionKind` / `EVENT_ACTION_KINDS` 改为 `DeathActionKind` / `DEATH_ACTION_KINDS`，`drop_materials` 仍由内容层逐角色声明并留在 `DECLARED_ACTION_KINDS`，seeds 的声明改为 `drop_materials`。计划类型 `DeathPlan`；终结工具名 `finish_actor_death`，同时把 actor 现有的 `finish_turn` 改名为 `finish_actor_turn`，与 `finish_stage_turn` / `finish_world_turn` 统一为 `finish_<主体>_<阶段/场合>`；实现目录 `agents/death-plan/`，动作目录 `actions/death/`。
- **drop_materials 动作**：新增 `actions/death/drop-materials.ts`，工具名登记进 `DEATH_ACTION_TOOL_NAMES`，收工具契约、参数解析、校验与落账。工具一次收 1–2 条材料，只把 `drop_materials` 动作暂存进死亡计划，不直接落库；提交由 `finish_actor_death` 完成。删除 `agents/drop/{input,run,tool}.ts`。材料仍是框架唯一主动创造的道具，唯一入口是 `drop_materials`，取走仍只走 `loot`。
- **死亡计划**：仿 `actor-turn` 但收小——`context.ts` 从 state / actor 派生死亡阶段能力（`actionsInPhase(actor.actions, "death")`）与防泄漏用角色名；`plan-session.ts` 暂存 `DeathAction`、终结时冻结 `DeathPlan`；`prompt.ts` 只写死亡事实与流程约束；`tools.ts` 只放终结工具；`turn.ts` 用 `runTurnLoop` 跑并返回计划。沿用死者 memory 与 system prompt，`mutateMessages: false`；不写 memory、观察或公共事件，不落 `turn_plans`，不推回合时刻。任务输入仍只带形态与情景条件，世界前提由 memory 带入。
- **计划语义**：与 actor-turn 一致，只有调用 `finish_actor_death` 冻结的计划才算数；未终结的草稿整份作废、不写材料，loop 失败记 `dropFailure`。没有材料时也必须由模型自己调用 `finish_actor_death` 提交空计划，不自动终结；`drop_materials` 要求至少 1 条材料，不再用 `items: []` 表示空掉落。
- **材料写入**：批内不去重、不额外拒收，沿用现有写入口径——同类材料合并数量，不同类各自成行；与已有道具定义的 key / 名字冲突仍整批拒绝，整批失败靠落账事务回滚。
- **编排**：`game-ops/corpse-settle.ts` 第三段改为「声明了 `drop_materials` → 跑死亡计划 → 同一事务落账」。落账沿用 `markCorpseTaskDropped` + `writeDroppedItems` + `bumpGameVersion`；计划失败只记 `dropFailure`，按无材料收尾。`drop: null` 关闭整步的行为保留（注入类型改贴死亡计划）；条件推理失败不挡死亡计划，任务里的情景条件回落到「无记录」；失败不补跑。
- **提示词分工**：死亡计划任务提示词定义死亡处境、可用动作与计划流程；`drop_materials` 工具描述写清动作自身的契约（留下的材料能被 `loot` 搜走、实体残留、key / 名字 / 外观 / 数量、公共标签不得含角色名或秘密、不包含原有随身道具）。重写而不是挪旧 `buildDropInput`。隐私只靠提示词与角色名校验，不新增机制检查。

## 动手清单

- 类型与目录：`kernel/actor-action.ts`（`DeathActionKind`）、`kernel/death-action.ts` 与 `kernel/plan/death.ts`、`actions/catalog.ts`、`actions/availability.ts`、`actions/tool-names.ts`、`actions/death/{drop-materials,apply}.ts`、`agents/death-plan/*`；删除 `agents/drop/`。
- 编排与持久化：`game-ops/corpse-settle.ts`、`game-ops/death-after-turn.ts`、`game-ops/services.ts`、`game/kernel/death.ts` 与相关测试辅助；`writeDroppedItems` 保持事务内调用。
- 内容与声明：三处 seeds 的 `actions` 声明由 `drop` 改为 `drop_materials`（`woodland-hunting-ground.ts` 野猪；`bell-monastery.ts` 犬、小鼠、鼠王），同步三份 seeds md 验收表。
- 终结工具改名：`finish_turn` → `finish_actor_turn` 的 44 处引用一并换掉（`ACTOR_TOOL_NAMES`、actor-turn 工具表 / 提示词 / 测试假服务，以及 `docs/action-classes.md`、`docs/actor-actions-memory.md`）。
- 提示词登记：`prompt-audit/prompt-sites.ts` 增加 `death-plan` 站点，移除 `bypass` 里的 drop 项。
- 文档与术语：`docs/action-classes.md`（事件动作 → 死亡动作、事件阶段 → 死亡阶段、实现归属）、`docs/terminology.md`（事件动作改死亡动作、补死亡计划）、`docs/items.md` 掉落段、`docs/actor-actions-memory.md`、`docs/agents.md`、`docs/readonly-agents.md`、`docs/seed-authoring.md`；`docs/turn-flow.md` / `docs/game-jobs.md` 如有旁路表述一并核对。
- 测试：同步 `drop.test.ts`（假服务改为 `drop_materials` → `finish_actor_death` 两步）、`action-phase-planning.test.ts`、`action-sources.test.ts`、`available-actions.test.ts`、`tool-naming.test.ts`、`prompt-sites.test.ts`、`world-premise-context.test.ts`、`woodland-hunting-ground-loot.test.ts`、`corpse-tasks.test.ts`，以及各测试假服务里的 `drop_materials` 分支。
- 收尾验证：typecheck、test:unit、biome、check-reexports、check-docs、lint:md、check-terms；不 commit。
