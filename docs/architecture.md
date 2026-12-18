# 架构与契约

## 包职责

- `@ai-trpg/server`：路由、校验、事务与业务规则；`game` 服务层承载 game 聚合，状态真相在 PostgreSQL。
- `@ai-trpg/web`：玩家端页面与交互，只读观看者投影。
- `@ai-trpg/admin`：控制面的图形界面，只监听本机；读活状态、轨迹、记忆与探针，与 web 是两套读者。
- `@ai-trpg/api-client`：契约层，生成的类型、`openapi-fetch` 客户端与错误适配。
- `@ai-trpg/embedding`：embedding 协议、模型常量、向量校验与 HTTP 客户端，server 与 CLI 共用。
- `@ai-trpg/embedding-service`：本机 embedding 服务进程，独占模型加载与推理，只监听回环地址。
- `@ai-trpg/engine`：跨端共用的纯引擎——`Stats`、规则插件契约与唯一插件表、玩法口径。只依赖 `zod`，不读库、不写状态；服务端用它结算，客户端预览用它复算。
- `@ai-trpg/shared`：跨端稳定事实，只放服务名、API 版本、默认端口与开发期账号默认值。准入判据是「第一次请求之前两端必须一致」：要出现在响应里的走契约，客户端读生成类型；只有不必下发、两端又都要算的才放这里。领域词表不进共享包——属性名、道具大类都以 `label` 下发，搬进来会让 `shared` 反向依赖引擎。

依赖方向：`web` 与 `admin` → `api-client` + `shared`，需要预览时再 → `engine`；`server` → `engine` + `shared` + `embedding`；`embedding-service` → `embedding` + `shared`；`engine` 不依赖任何 app。反向不允许。所有包直接导出 TypeScript 源码，不另建构建层。目标拓扑是「客户端 ⇄ 业务服务端 ⇄ PostgreSQL」；embedding 服务是业务服务端的内部依赖，经 HTTP 调用，不对浏览器开放；`agent:game` 与 HTTP 复用同一组编排，服务端不保留跨请求的权威世界对象。

权限边界：服务端拥有数据与审查的权威；admin 身份拥有运维级读取与生命周期控制，只读，不能推进；推进归正式客户端与开发期入口（开发身份保留全部权利）。**以角色身份写入只属于局主**：玩家动作与调试接管不接受运维身份。

两个客户端读的不是同一份投影：`web` 只读观看者投影，`admin` 读控制面。这条分界由 `scripts/check-client-scope.mjs` 守住。

→ 参见：[开发规范](conventions.md)

## 分层与依赖方向

服务端内部是单向的：传输 → 编排 → 服务，基础设施被各层调用。

| 层 | 位置 | 决定什么 | 依赖 |
| --- | --- | --- | --- |
| 传输（HTTP） | `routes/` | 输入校验、身份、错误码与响应形状 | 编排层 |
| 传输（进程内 CLI） | `cli/agent-game/` | 参数、帮助、输出信封与退出码 | 编排层 |
| 传输（跨进程 CLI） | `cli/agent-api/` | 同上，执行体是一次 HTTP 调用 | HTTP 契约 |
| 编排 | `game-ops/` | 一次操作动哪些实体、什么顺序、注入哪组依赖，以及稳定的输出形状 | 服务层、`debug/` |
| 服务 | `game/` | 玩法、结算、回合与持久化原语 | 基础设施的类型与具名函数 |
| 基础设施 | `db/`、`debug/`、`llm/`、`deepseek/`、`rag/`、`imagegen/` | 连接、语料、模型与检索 | 不依赖上层 |

依赖只能向下。**玩法模块不写 SQL**：动作、道具效果、stage / world 回合、死亡与外观只调用 `game/persistence/` 的具名读写原语；只读查询在 `game/lookup/`，结算在 `game/settlement/`，事务边界在 `game/settle-plan/`，建局与状态装配在 `game/create-game/`、`game/game-state/`。`test/persistence-boundary.test.ts` 用源码扫描守住这条边界。

`game/` 是业务层：不含 HTTP 适配、进程与调度、外部服务客户端，只消费它们的类型、常量与默认实例；`db/` 与 `debug/` 同理，可以调具名函数，不持有连接、不自己开副作用。

`game/` 内部再分两层，判据是「谁驱动谁」：`game/kernel/` 放内容形状与文本渲染，零 I/O；`game/agents/` 放吃世界宪法的那一组，只被外面驱动，反向调用只有结算、动作、台词准入与建局四组。属性块与玩法规则归 `@ai-trpg/engine`；规则槽与插件表归那里，服务端不另建注册表。规则快照仍归世界行。分类判据与登记表见 [Agent 与工具](agents.md)，规则槽与扩展判据见[玩法规则插件](rules.md)。

编排为什么单独一层：`agent:game` 与 HTTP 是同一件事的两个入口，各自拼流程就会让「该推进谁」「要哪几个推理依赖」长出两份答案。所以编排只在 `game-ops`，传输层只做搬运；回合落账入口（`runAgentTurn` / `submitPlayerTurn`）也只由 `game-ops` 调，落账之后的几段在那边。`agent:api` 是刻意的例外：它在另一个进程里，只能经过 HTTP 契约，能力对齐来自「同名命令 ↔ 同一端点 ↔ 同一份编排」。

这条方向由 `test/dependency-boundary.test.ts` 的源码扫描守住。

## 契约链

路由里的 Zod schema 是唯一契约源：导出 OpenAPI 3.1，再用 `openapi-typescript` 生成客户端类型，交给 `openapi-fetch` 消费。只有声明了 response schema 的路由才进入契约；新增路由漏写 response 属于服务端缺陷，不在客户端补类型。

### 两个投影

一局有多份读模型，各有名字，不互相冒充：

| 投影 | 谁读 | 是什么 |
| --- | --- | --- |
| 观看者投影 `ActorView` | 客户端 | 某个角色眼里的世界：按观察者渲染的名字、在场名单、锚点与出口，以及在场每个角色的面板读数（背包、穿戴、属性、结算期读数与状态效果），粒度与自己那一份相同 |
| 感知日志 `ActorLog` | 预留（客户端暂不展示） | 该角色真正收到的几类观察与反馈，来自他自己的记忆 |
| 可用动作 `ViewerAction[]` | 客户端（只读浮窗） | 这个角色此刻能用的动作、来源与候选：固有 ∪ 槽位携带 ∪ 持有携带 |
| 舞台名单 `GameStageMap` | 客户端 + 编排 | 全舞台的在场名单：id、真名与隐匿。编排按 id 定位；给玩家看多少由渲染层决定 |
| 活状态 `state` | 控制面：`agent:api`、管理后台、排查 | 上帝视角的全量投影，含世界宪法、prompt 与真实签名 |

客户端读的投影是**已定型的契约**：形状源在 `game/client-view` 的 `ActorView`，`routes/schemas/client-view.ts` 用 `satisfies z.ZodType<ActorView>` 逐字段对照，引擎改字段会在编译期打断。活状态不服务任何按字段消费的页面，因此保持 `unknown`，不抄一份内部类型。

三份读模型的分工是「客户端该读哪个」的唯一答案：观看者投影已经遮蔽好，直接渲染；舞台名单是世界状态，客户端自己决定给玩家看多少；活状态属于控制面，不进页面。信息差归渲染层，服务端权威与 actor 的上下文边界归[信息披露](information-disclosure.md)。

契约的形状服务于一条约束：**状态不缓存**。控制游戏流程一律基于最近一次 GET；写请求不携带状态，同一局的写入在锁住 game 行的位置排成一条。跑回合的写请求只回作业 id，客户端读作业快照或重读投影。`version` 是变更计数：跑回合入口用它做一次「视图过期」比对，那是拒绝拿旧视图做决定，不是复用旧状态；条件请求只用于省带宽。公共事件流只读、只追加，不参与判定，可按游标分段缓存显示。

→ 参见：[数据库](database.md)（读取分层）、[根 README](../README.md)（端点与启动）

## 请求与错误

页面经 `openapi-fetch` 发请求；服务端用 Zod 校验输入并序列化输出，业务错误统一转成结构化响应。所有非 2xx 响应统一为三个字段：稳定的机器可读 `error` 枚举、`message`、可选 `details`。客户端展示文案统一经过错误适配层，页面不自行拼接。字段与错误码的命名归开发规范。

→ 参见：[开发规范](conventions.md)

## 实体序号

身份用 UUID；排序另有一条每局递增的实体序号。world / stage / actor / signature / item 在创建时从本局计数器取号，所以同一局内任意两个实体都能比较，同一份内容重复开局会得到相同的序号。

序号只服务于确定性排序与复现：它不表达叙事顺序，也不是外键；道具换归属时沿用原序号，不会因为被拾取而跳到列表末尾。

→ 参见：[Actor 行动与记忆](actor-actions-memory.md)

## 拉取循环

运行时只有一个驱动：拉取。agent 在回合开始时读自己的 memory 与当前状态，规划并提交动作；动作只改状态与事件流，不把结果推回任何人的上下文。事件先落到 stage，stage 更新 environment，actor 下一回合才读到；动作不需要舞台表达时，环境更新延后到下一次舞台回合。

四条约束，新增能力时都要满足：

- 状态只由拥有它的回合写：environment、可交互锚点与通道归 stage 回合，外观归外观阶段；生命周期归运维关闭。
- 推理端只读控制面，不写 actor 记忆、不产出面向 actor 的上下文；它只产出结构化见证（来源、目标与文本分开），名字与指代由引擎按观察者渲染。actor 自己行动的数值后果走既有伤害通道回写行动反馈；见证按可见范围分投公共流、舞台观察与目标观察。
- 事件只追加到对应 owner 的 memory，不更新状态、不唤醒 agent。跨 owner 写记忆只有 `memory/world-channel.ts` 一个入口。
- actor / stage / world 都显式推动；world 在游戏编排里是占位回合，真实仲裁只走开发期。唯一自动的是落账之后的追加阶段：agent 词缀、死亡宣布，以及死亡宣布之后对那具尸体的收尾与掉落作业；死亡宣布在行动回合内同步完成，收尾在独立 `turn.corpse` 作业里并发执行，只追加、不回滚、不触发另一个 agent。

主动推会同时引入时序、重复消费、跨作用域泄漏与上下文膨胀；拉取循环把这四件事收敛到回合边界。`test/state-writer-boundary.test.ts` 守住写入点的唯一性。

agent 的 pull 只读 environment、可交互锚点、观察与自己的 memory，不含 `game_messages`——那是 server→web 的事件通道，上帝视角、带名字。actor 获取的信息一律是 pull，这正是信息披露不变量成立的前提；若要让 actor 从推理端的缓存里「取信」，也必须做成它自己的 pull 步骤。

→ 参见：[Actor 行动与记忆](actor-actions-memory.md)、[信息披露](information-disclosure.md)

## LLM 层

LLM 是服务端内部依赖，不是客户端可调用的 API：浏览器只提交业务请求、展示业务结果，不接触模型名、prompt、tools 或 provider key。LLM 输出视为不可信中间数据，经业务校验后才能改变状态；provider 错误映射为业务错误，原始细节不透给客户端。

provider 无关的 `llm` 与 DeepSeek 实现 `deepseek` 的分层见 [LLM 基础组件](llm.md)。结算顺序固定：计算端先结算并提交，推理端只在提交之后追加；推理端失败只等于「这次没有追加」，不回滚计算端，也不阻断同回合的其它阶段。详见 [词缀](affixes.md)。

→ 参见：[Agent 与工具](agents.md)、[过程轨迹](debug-workflow.md)
