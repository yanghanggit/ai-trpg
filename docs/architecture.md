# 架构与契约

## 包职责

- `@ai-trpg/server`：路由、校验、事务与业务规则；`game` 服务层承载聚合，状态真相在 PostgreSQL。
- `@ai-trpg/engine`：跨端共用的纯引擎——数值与规则插件，只依赖 `zod`，不读库、不写状态；服务端结算与客户端预览共用。
- `@ai-trpg/shared`：跨端稳定事实（服务名、API 版本、默认端口、开发期账号默认值）。准入判据是「第一次请求之前两端必须一致」：响应里的形状走契约，领域词表不进来。
- `@ai-trpg/embedding`：embedding 协议、模型常量与 HTTP 客户端，server 与 CLI 共用。
- `@ai-trpg/embedding-service`：本机 embedding 服务进程，独占模型加载与推理，只监听回环。
- `@ai-trpg/api-client`：契约层，生成类型、`openapi-fetch` 客户端与错误适配。
- `@ai-trpg/web` / `@ai-trpg/admin`：两套读者——前者是玩家端，只读观看者投影；后者是本机控制面，读活状态、轨迹、记忆与探针。

依赖方向：`web` / `admin` → `api-client` + `shared`（预览再 → `engine`）；`server` → `engine` + `shared` + `embedding`；`embedding-service` → `embedding` + `shared`；`engine` 不依赖任何 app，反向不允许。所有包直接导出 TypeScript 源码，不另建构建层。拓扑是「客户端 ⇄ 业务服务端 ⇄ PostgreSQL」；embedding 服务是服务端的内部依赖，经 HTTP 调用，不对浏览器开放；`agent:game` 与 HTTP 复用同一组编排，服务端不保留跨请求的权威世界对象。

权限边界：服务端拥有数据与审查权威；运维身份只读控制面与生命周期控制，不能推进；推进归正式客户端与开发期入口，以角色身份写入只属于局主。两个客户端的投影边界由守卫脚本守住。

→ 参见：[开发规范](conventions.md)

## 分层与依赖方向

服务端单向分层：传输（`routes/`、`cli/`）→ 编排（`game-ops/`）→ 服务（`game/`），基础设施（`db/`、`debug/`、`llm/`、`deepseek/`、`rag/`、`imagegen/`）被各层调用。传输层只搬运与校验；编排决定一次操作动哪些实体、顺序与依赖注入；玩法不写 SQL，只调用具名持久化原语；`game/` 不含 HTTP 适配、进程调度与外部客户端。

编排单独成层，是因为 `agent:game` 与 HTTP 是同一件事的两个入口，回合落账入口只由 `game-ops/` 调；`agent:api` 是刻意的例外，跨进程只经过 HTTP 契约。`game/kernel/` 零 I/O，放内容形状与文本渲染；`game/agents/` 只被外面驱动；属性块与规则归 `@ai-trpg/engine`，分类判据见 [Agent 与工具](agents.md)，规则槽见[玩法规则插件](rules.md)。

## 契约链

路由 Zod schema 是唯一契约源：导出 OpenAPI，生成 `@ai-trpg/api-client` 类型，再由 `openapi-fetch` 消费；只有声明 response schema 的路由进入契约，漏写属于服务端缺陷。

读模型各有名字，不互相冒充：

- 观看者投影 `ActorView`：给玩家看的、按观察者渲染的某个角色视角。
- 感知日志 `ActorLog`：角色实际收到的观察与反馈，客户端暂不展示。
- 可用动作 `ViewerAction[]`：角色此刻可用的动作、来源与候选。
- 舞台名单 `GameStageMap`：全舞台在场名单；编排按 id 定位，渲染层决定给玩家看多少。
- 活状态 `state`：控制面全量投影，不进页面。

`ActorView` 的形状由服务端 schema 逐字段锁住；活状态不服务按字段消费的页面，保持 `unknown`，不抄内部类型。信息差归渲染层，服务端权威与 actor 的上下文边界归[信息披露](information-disclosure.md)。

契约服务于一条约束：**状态不缓存**。控制流程基于最近一次 GET，写请求不携带状态，同一局的写入在 game 行上串行；跑回合的写请求只回作业 id，客户端读作业快照或重读投影。`version` 是变更计数，用于拒绝基于旧视图做决定，条件请求只用于省带宽；公共事件流只读、只追加，可按游标分段缓存显示。

→ 参见：[数据库](database.md)（读取分层）、[根 README](../README.md)（端点与启动）

## 请求与错误

页面经 `openapi-fetch` 调用服务端；服务端用 Zod 校验输入并序列化输出，业务错误统一为 `error` / `message` / 可选 `details`。客户端展示文案经错误适配层，页面不自行拼接；字段与错误码命名归开发规范。

→ 参见：[开发规范](conventions.md)

## 实体序号

身份用 UUID；每局另有递增实体序号，供同局实体比较与重复开局复现。序号只服务于确定性排序与复现，不表达叙事顺序、不是外键，换归属时沿用。

→ 参见：[Actor 行动与记忆](actor-actions-memory.md)

## 拉取循环

运行时只有一个驱动：拉取。agent 在回合开始时读自己的 memory 与当前状态，规划并提交动作；动作只改状态与事件流，不把结果推回任何人的上下文；环境变化留到下一次舞台或 actor 回合才被读到。

- 状态只由拥有它的回合写。
- 推理端只读控制面，不写 actor 记忆、不产出面向 actor 的上下文；只产出结构化见证，由引擎按观察者渲染并按可见范围分投。
- 事件只追加到对应 owner 的 memory，不更新状态、不唤醒 agent；跨 owner 写入只有一个入口。
- actor / stage / world 显式推动；唯一自动的是落账后的追加阶段（词缀、死亡宣布与尸体收尾），只追加、不回滚、不触发另一个 agent。

主动推会引入时序、重复消费、跨作用域泄漏与上下文膨胀，拉取把这些收敛到回合边界。agent 的 pull 只读 environment、锚点、观察与自己的 memory，不含 `game_messages`（server→web 的事件通道）；actor 信息一律走 pull，这是信息披露不变量成立的前提。

→ 参见：[Actor 行动与记忆](actor-actions-memory.md)、[信息披露](information-disclosure.md)

## LLM 层

LLM 是服务端内部依赖，不是客户端可调用的 API：浏览器只提交业务请求、展示业务结果，不接触模型名、prompt、tools 或 provider key。LLM 输出视为不可信中间数据，经业务校验后才能改变状态；provider 错误映射为业务错误，不暴露原始细节。provider 分层见 [LLM 基础组件](llm.md)；结算先于推理落账，推理失败只等于这次没有追加，不回滚计算端，也不阻断同回合其它阶段，详见 [词缀](affixes.md)。

→ 参见：[Agent 与工具](agents.md)、[过程轨迹](debug-workflow.md)
