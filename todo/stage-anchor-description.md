# 锚点描述与舞台环境的分工

已定口径（本次只收紧内容与文档，不改引擎流程）：

- **`environment` = 外观快照**：此刻看得见、听得到、闻得到的完整画面，必须覆盖每个锚点当下的外观；会变的事实只住这里。
- **`anchor.description` = 特殊信息**：这条锚点独有的、表面之外且稳定的事实；**可选，不必要就留空**；不复述环境。
- **不写进 description**：当前状态与可用性（归 `environment` 与 stage 软约束）、用途与行为规律（名字与环境已表达可供性，约束写 `stage.profile`）、机械后果（归词缀 / 状态效果）、真正来历与秘密（归 `stage.profile` / 知识库）。
- **披露点不变**：`description` 仍直接进 actor 提示词与 `lookStage`；为了不被观察到的信息，靠内容层不写或写谜面，不加观察门槛、不改形状校验、不改渲染。

待办（做完就删掉这一条）：

- `docs/stage.md`：写清 `environment`（外观快照、覆盖所有锚点当下外观）与 `anchor.description`（特殊信息、可选留空、不复述外观）的分工，替换「锚点描述仍只写看得见的样子」的旧口径。
- `docs/seed-authoring.md`：把三条写作判据写进舞台段——描述外观归 `environment`；用途/规律不写；表面之外且不会变假的特殊信息才进 `description`，否则留空。
- 三个 seed 逐个收紧 `anchor.description`（清空 / 改写为特殊信息 / 留谜面），并升 `contentVersion`：`broken-bridge-inn.ts`、`crow-grave.ts`、`bell-monastery.ts`。
- 同步 mock 内容镜像：`apps/web/src/mock/fixtures/brokenBridgeInn.ts`、`crowGrave.ts`、`bellMonastery.ts`。
- 跑一遍相关测试与类型检查，确认无断言依赖旧描述文本。
