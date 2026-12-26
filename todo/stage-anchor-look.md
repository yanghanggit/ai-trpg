# 锚点样貌（`anchor.look`）

已定：anchor 增 `look`（中文：锚点样貌），只写该锚点自身看起来的样子；`stage.environment` 改为舞台的宏观全局图，不再要求覆盖每个锚点当下外观；`anchor.description` 保持特殊信息定位，不复述样貌。字段名避开 `appearance` / `form`，那是 actor 的外观与形态。

待定：

- `look` 必填还是可选？建议必填、非空单行。
- 运行时能否通过 `add_anchor` / `update_anchor` 写 `look`？建议能，仍受「一轮最多一次锚点变更」限制；或只由内容层定。
- 渲染格式：建议锚点行按 `名字（key：…）：look。description。` 衔接，缺哪段省哪段。
- 披露点维持现状（直接进 actor 提示词与 `lookStage`）？

计划：

1. 形状与守卫：`world-definition/schema.ts`、`kernel/anchor-text.ts` 加 `look` 规则；invariants 守卫同锚点名（禁角色名、未打通舞台名）；运行时写入同规则。
2. 写入通道：按待定结论扩展 `add_anchor` / `update_anchor` 工具参数与落账校验（`agents/stage-turn/anchors.ts`）。
3. 读取与渲染：`stage-state/describe.ts`、actor 提示词、`lookStage`、舞台提示词、world 舞台视图、`memory/prompts.ts` 开场快照、`client-view` 与 web/admin 锚点面板。
4. 文档：`docs/stage.md`、`docs/seed-authoring.md` 改口径；`docs/terminology.md` 增「锚点样貌」并改「环境只写此刻看得见的样子」。
5. 内容：三个 seed 的 `environment` 收成宏观图，锚点外观拆进 `look`，`description` 只留特殊信息；升 `contentVersion`，同步 web mock fixtures。
6. 测试：补 `look` 的形状/守卫/渲染断言，跑 server、web、admin 测试、lint、typecheck、docs 检查，并走一遍 `agent:game` e2e。
