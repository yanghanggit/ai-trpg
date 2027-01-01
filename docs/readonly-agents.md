# 只读辅助 Agent

探针与本局回顾都是只读的辅助 agent，只服务开发、走查与测试，不推进游戏、不写数据库。两者共用同一条旁路底线：借目标已有的宪法与记忆回答，不补写状态，也不产生世界事实。

## Agent 探针

探针是对 agent 实体的一次只读记忆检查：读取目标的 system prompt 与 memory，临时追加一句话，调用一次 LLM 并返回回答；不进入行动计划，不写入 memory，不改变游戏状态，也不注入当前 observation。追加的那句话可以是问题，也可以是一句判断——探针看的是目标会怎么回应，不是它肯不肯答题。

它回答的是「这条信息真的进 memory 了吗」：检查关键行动结果、道具归属变化、private 事件是否写进了正确的 memory，以及目标仅凭记忆如何理解状态。探针不是行动，也不是对话事件——问 actor「你身上还有什么」不会让他移动、攻击，也不会落账一个回合。

### 目标

world、stage、actor 三类记忆主体都能问。目标是记忆主体而不是另一种实体，所以记忆读取与探针用同一套门牌——问谁就是读谁，解析只在 `resolveMemoryOwner` 一处。

目标决定注入什么，除此之外没有别的差别：actor 探针只带 actor 的 system prompt 与 memory，不注入当前舞台、自身道具或 observation；stage 探针不注入 environment、角色或舞台道具；world 探针只带世界宪法与它自己的记忆，不注入任何舞台。

这样探针答不上来就是正常信号：若结果没有进入 memory，探针应当无法回答，而不是被当前状态补齐。actor 的所在与在场从建局起有一条开局观察兜底，所以第 0 刻也能答；之后的现状仍只能靠回合写入记忆，探针不会替你补。stage 探针能看到本舞台的 private 事件，这是 stage memory 的既有可见性，不改变 actor 的可见范围；world 探针能看到跨舞台的事实，那是世界自己的全知范围。

### 边界与入口

探针使用 memory 副本，不追加真实 memory，不写 `game_messages`，不递增 game version，不调用结算层，不修改 environment、道具、位置或 HP。探针的 LLM 通讯只进过程轨迹，不属于游戏 memory。

探针是旁路的只读形态：与掉落、情景条件一样，借目标自己的记忆、沿用目标的宪法，不新建实体也不写记忆；产物只回调用方，推理是一次 `complete`、不带工具，因此不经过 `agents/bypass/` 的工具回路。分类见 [Agent 与工具](agents.md)。

`agent:game probe` 用 `--actor`、`--stage` 或 `--world` 指定目标，`--message` 给那句话；输出包含目标类型、目标名称、回答与 finish reason，不返回可变游戏状态。HTTP 面按同一套记忆主体门牌入队 `game.probe`（与 `GET /games/{game}/memory` 一致），回答落在作业结果里，`agent:api probe` 等终态后打印它。

## 本局回顾

`recap` 是一个只读的系统内部辅助 agent：在任意时刻读取全部 actor / stage / world 的私有 memory 与公共事件流，输出一段当前阶段的回顾。它不是世界内角色，不写 memory、不改变游戏状态、不写 `game_messages`。

### 约束

提交前必须已读取 `list_memories` 返回的每一个实体，并调用 `read_events`；缺任何一项，`submit_recap` 会被拒绝并告知缺失实体。这是为了阻止 agent 凭摘要或常识补写未读到的视角。

读取默认用当前 memory 视图；显式要求 `includeArchived` 才会递归展开 compact 归档树，用于回述被压缩掉的细节。

### 口径与输入

回顾口径在 `seeds/world-functions/recap.ts` 共享，不随内容家族重复，管语气、输出目标、事实边界、称呼认知差异与「不出现框架用语」；题材与边界只经每局的世界前提带入。运行时任务提示词只带本局标识与实体数量，具体事实经工具读取。

游戏可在任意状态运行；`closed` 只意味着运维停止了这一局，不表示回顾有明确结局。宪法只用于对齐称谓与意象，不作为事实来源。

### 入口与产物

入口：`POST /games/{game}/recap` 入队一个 `game.recap` 作业（202 + 作业行），多次迭代在 worker 里跑；作业结果里是文件路径与迭代数 / 读数，正文在文件里。`agent-game recap` 直连数据库，同步跑完并把正文一起打出来。

文件写到 `var/recaps/<user>/<gameSlug>/`，目录内容 gitignore；同名不覆盖，追加序号。

### 边界

这是开发期观察工具，不是玩家可见功能；不自动在游戏结束时触发；不把回顾写回数据库；不展开归档，除非显式要求；不做质量评分；不参与任何状态推进或结算。

→ 参见：[开发期 Agent 工作流](dev-workflow.md)、[Actor 行动与记忆](actor-actions-memory.md)、[数据驱动](data-driven.md)、[Agent 与工具](agents.md)
