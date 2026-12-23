# LLM 输出多语言健壮性

剩下的清理项是「名字仍被当作机器引用」；按对象拆成独立子任务，可分别实现与验证。

| 子任务 | 做什么 | 约束与依赖 |
| --- | --- | --- |
| D2 锚点引用 | 锚点目标统一按 `anchor.key` 解析：actor 动作的 `pickup` / `fit` / `use` / `move.fromAnchor`、stage 的 `remove_anchor` / `update_anchor`、词缀见证的 `targetAnchor`。 | 玩家/控制面入口可保留标签，在入口归一成 key；提示词继续展示标签；给模型的锚点引用形式待定。 |
| D3 裁决 agent 引用 | stage-turn 的 `apply_status_effect.targetActorName`、`open_passage.targetStageName` 与 world-turn 的 `lookStage` / `notify_stage.stageName` 改用稳定 actor/stage 引用。 | 只改 god-view agent 工具与仲裁；提示词仍展示名字；不涉及真实名字入口。 |
| D4a 自身持有道具动作 | `use` / `fit` / `equip` / `unequip` 的道具参数改用稳定道具引用；模型工具枚举引用并展示名字。 | 玩家/控制面入口可保留道具名并归一；`equipment` 仍按名字存储，不在本项。 |
| D4b 目标持有与转移道具动作 | `give` / `steal` / `loot` 改用稳定道具引用；保留穿戴保护与部分搜刮语义。 | 与 D4a 共用引用口径与入口归一策略。 |
| D4c 舞台拾取 | `pickup` 改用稳定道具引用，并与锚点 key 一起定位舞台道具。 | 依赖 D2 的锚点引用与 D4 的道具引用口径。 |
| D5 协议舞台名残留 | `use.targetStageName` 目前只能写当前舞台名，改为稳定舞台引用或明确的当前舞台标记。 | 小清理，可并入 D2/D3。 |

边界（不纳入这些子任务）：

- `call` / `teleport` / `recall_route` 写真实名字是玩法语义入口，不迁移。
- 展示文本、记忆、观察 metadata、名字守卫与名字审计继续使用名字；内容层已有内容 key、锚点 key 与道具 key，不单列种子迁移。
- `actor.equipment` 改存道具稳定身份是独立的结构清理，待需要时单列。
- 词缀自身的 `affixName` 是内容定义名且没有独立 key；若也要结构化，需另设内容 key，另行评估。

待定：

- 给模型的锚点引用直接用 `anchor.key`，还是用舞台内序号（动态锚点的 key 是 UUID）。
- 道具引用用 `seq`、`id` 还是 `key`；玩家 API / web 是否继续用名称输入，由入口统一归一。
- 未命名/重名展示文案的具体写法与是否需要按语言本地化。
