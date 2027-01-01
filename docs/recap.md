# 本局回顾

`recap` 是一个只读的系统内部辅助 agent：在任意时刻读取全部 actor / stage / world 的私有 memory 与公共事件流，输出一段当前阶段的回顾。它不是世界内角色，不写 memory、不改变游戏状态、不写 `game_messages`。

## 约束

提交前必须已读取 `list_memories` 返回的每一个实体，并调用 `read_events`；缺任何一项，`submit_recap` 会被拒绝并告知缺失实体。这是为了阻止 agent 凭摘要或常识补写未读到的视角。

读取默认用当前 memory 视图；显式要求 `includeArchived` 才会递归展开 compact 归档树，用于回述被压缩掉的细节。

## 口径与输入

回顾口径在 `seeds/world-functions/recap.ts` 共享，不随内容家族重复，管语气、输出目标、事实边界、称呼认知差异与「不出现框架用语」；题材与边界只经每局的世界前提带入。运行时任务提示词只带本局标识与实体数量，具体事实经工具读取。

游戏可在任意状态运行；`closed` 只意味着运维停止了这一局，不表示回顾有明确结局。宪法只用于对齐称谓与意象，不作为事实来源。

## 入口与产物

入口：`POST /games/{game}/recap` 入队一个 `game.recap` 作业（202 + 作业行），多次迭代在 worker 里跑；作业结果里是文件路径与迭代数/读数，正文在文件里。`agent-game recap` 直连数据库，同步跑完并把正文一起打出来。

文件写到 `var/recaps/<user>/<gameSlug>/`，目录内容 gitignore；同名不覆盖，追加序号。

## 边界

这是开发期观察工具，不是玩家可见功能；不自动在游戏结束时触发；不把回顾写回数据库；不展开归档，除非显式要求；不做质量评分；不参与任何状态推进或结算。

→ 参见：[开发期 Agent 工作流](dev-workflow.md)、[Actor 行动与记忆](actor-actions-memory.md)、[数据驱动](data-driven.md)
