# actor 工具分层披露（look_stage / get_self 重构）

分支 `feat/actor-tool-tiered-disclosure`。目标：把 actor 侧的信息暴露拆成多层，按需多级披露，减少每回合固定注入的事实。

## 现状（重构前的事实）

- 入口：`apps/server/src/game/agents/actor-turn/tool-names.ts` 的 `ACTOR_TOOL_NAMES`（唯一名字来源）；构造在 `tools.ts`，处理与装配在 `turn.ts`。
- 两个工具都无条件暴露、零参、只读、不占行动名额、不写记忆，进 `ACTOR_LOOKUP_TOOL_NAMES`（任务提示词第 1 步点名）。
- `look_stage` → `describeStageForActor`：舞台名、按观察者脱敏的 environment、感知后的同舞台名单（含尸体/穿戴/掉落背包）、区域与通路及挂载道具/布景、可去方向、记得封着的出口、可传送目标（有 `teleport` 时）。刻意不收舞台名参数。
- `get_self` → `describeSelf`：外观、`describeStats`（HP/上限、力量/敏捷源属性、伤害、格挡、状态效果、存活/隐匿；省略智慧）、穿戴、全部道具。
- 回合初始输入（`prompt.ts` 的 `renderActorTurnInput`）已固定注入：时间、舞台与脱敏 environment、自己一行状态（HP/力量/敏捷/效果名）、同舞台名单、区域、通路、可作用对象、可移动至、记得封着、可传送、任务三步与 hints。
- 观察者渲染共用 `observed-stage.ts`（`renderStageEnvironmentForActor`、`describeActorRoster`、`moveExitsForActor`、`sealedVisitedStageRefsForActor`），`client-view/actor.ts` 是同一规则的另一出口。
- 守卫测试：`actor-turn-prompt.test.ts`（两组工具名单、提示不复述单工具契约）、`game-slice.test.ts`（工具表只给 `get_self`，不给拆分旧名）、`recognition.test.ts`（回合输入与 `look_stage` 共用脱敏渲染）。

## 问题

- `look_stage` 与回合初始输入几乎逐项重复：规划期 state 是快照、动作只暂存不落账，二次调用拿不到新事实，只多花 token。
- 初始输入固定注入整张舞台面（区域/通路全部挂载项、完整名单），多数回合用不到，真正要用的信息淹没在固定文本里。
- `get_self` 一次性给全（外观 + 数值 + 穿戴 + 全部道具）；道具清单通常只在 give/use/丢弃等少数动作前才需要。
- 分层之后「哪层在初始输入、哪层靠工具拉」需要一条稳定判据，否则会退化成两份漂移的投影。
- 工具改名/拆分时提示词、hints、`ACTOR_LOOKUP_TOOL_NAMES`、测试都靠 `ACTOR_TOOL_NAMES` 同源，需保持。

## 待定决策

- 层次划分：例如 概览（固定注入的最小事实）→ 舞台细目 / 自身细目 → 单对象细目，各层边界与命名。
- 初始输入要砍到哪一层；砍掉的事实如果模型从不主动拉，是否会用猜的补（对照 `query` 的「不要替世界补写」口径）。
- 新工具的粒度：拆现有两个，还是另加「看某人 / 看某个区域或通路 / 看道具」之类的定向查询；是否收目标序号/道具序号做参数并配 enum。
- 多级披露的调用纪律：是否仍不占行动名额、是否限次、是否需要强制先粗后细。
- 与 `world-turn` 的 `look_stage`（同名、按舞台名参数）命名是否会撞；`test/tool-naming.test.ts` 的形态约束。
- 文档更新点：`docs/agents.md`「工具构造」与任务提示词分工，若有新概念先改术语表再改文案（`.pi/skills/` 下的流程）。

## 待办

- 定层次划分与初始输入/工具各自负责的边界，写入本文件后再动代码。
- 重构 `tools.ts` / `prompt.ts` / `observed-stage.ts` 的投影，保证只有一份单一来源。
- 加新工具与对应 builder、解析器、渲染；名字进 `ACTOR_TOOL_NAMES` 与分组名单。
- 更新守卫测试（`actor-turn-prompt.test.ts`、`game-slice.test.ts`、`recognition.test.ts`）。
- 补文档与提示口径；确认 `audit:prompts` 相关登记表无需新增站点。
- 完成后删掉本文件的已完成条目，并从 `todo/README.md` 撤表。
