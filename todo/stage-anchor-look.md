# 锚点样貌（`anchor.look`）

已定：

- anchor 增必填 `look`（中文：锚点样貌），非空单行，只写该锚点自身看起来的样子。
- `stage.environment` 是舞台这一层的宏观 look：全局图，视野大于单个锚点，不必逐个说明锚点；舞台与锚点是两个尺度的 look。
- `anchor.description` 保持特殊信息定位，不复述样貌，可留空。
- 运行时 `add_anchor` / `update_anchor` 可写 `look`；锚点每轮条数上限已移除（一次可调整多个，总数受 `MAX_STAGE_ANCHORS` 限制）。
- 渲染分行并带标签：锚点名一行（含 key），下面 `外观：…`、`描述：…`；描述缺省时不渲染该行。披露点维持现状（直接进 actor 提示词与 `lookStage`）。

待澄清：

- 「只由内容层定」具体指什么？若是「`look` 只能由内容层给初值」，与「运行时能写」冲突，需确认。

计划：

1. 形状与守卫：`world-definition/schema.ts`、`kernel/anchor-text.ts` 加必填 `look` 规则；invariants 与运行时写入共用同一守卫（禁角色名、未打通舞台名）。
2. 写入通道：扩展 `add_anchor` / `update_anchor` 工具参数与落账校验（`agents/stage-turn/anchors.ts`、`arbitrate.ts`），支持一次调整多个锚点（上限已移除）。
3. 读取与渲染：`stage-state/describe.ts`、actor 提示词、`lookStage`、舞台提示词、world 舞台视图、`memory/prompts.ts` 开场快照、`client-view` 与 web/admin 锚点面板，按「外观 / 描述」分行渲染。
4. 文档：`docs/stage.md`、`docs/seed-authoring.md` 改口径；`docs/terminology.md` 增「锚点样貌」与 `environment` 的舞台层 look 定位。
5. 内容：三个 seed 的 `environment` 收成宏观全局图，锚点外观拆进 `look`，`description` 只留特殊信息；升 `contentVersion`，同步 web mock fixtures。
6. 测试：补 `look` 的形状/守卫/渲染断言，跑 server、web、admin 测试、lint、typecheck、docs 检查，并走一遍 `agent:game` e2e。
