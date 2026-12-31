# 架构与契约

## 包职责

- `@ai-trpg/server`：业务服务端（路由、校验、事务、规则）；状态真相在 PostgreSQL。
- `@ai-trpg/engine`：跨端纯引擎（数值、规则），只依赖 `zod`，无 I/O。
- `@ai-trpg/shared`：第一次请求前两端必须一致的稳定事实；响应形状归契约，领域词表不进来。
- `@ai-trpg/embedding` / `embedding-service`：协议、模型常量与客户端 / 本机推理进程（独占模型，只监听回环，由 `server` 经 HTTP 调用）。
- `@ai-trpg/api-client`：契约层（生成类型与客户端适配）。
- `@ai-trpg/web` / `@ai-trpg/admin`：两类读者——玩家端读观看者投影，运维控制面读活状态、轨迹、记忆与探针。

依赖单向：客户端 → `api-client` + `shared`（预览可用 `engine`）；`server` → `engine` + `shared` + `embedding`；`embedding-service` → `embedding` + `shared`；`engine` 不依赖 app。

权限边界：服务端掌握数据与审查权威；运维只读控制面与关闭、删除，不能推进；推进归客户端与开发期入口，以角色身份写入且只由局主发起。

→ 参见：[开发规范](conventions.md)

## 分层与依赖方向

服务端单向分层：传输（`routes/`、`cli/`）→ 编排（`game-ops/`）→ 服务（`game/`）；基础设施（`db/`、`llm/`、`rag/`、`jobs/` 等）被各层调用。传输只搬运与校验；编排决定动哪些实体、顺序与依赖注入；玩法不写 SQL，只调用具名持久化原语，`game/` 不含 HTTP 适配、调度与外部客户端。

`game-ops/` 单独成层，因为 HTTP 与 `agent:game` 共用它落账回合；`agent:api` 是例外，跨进程只走 HTTP 契约。分类与目录见[Agent 与工具](agents.md)，规则槽见[玩法规则插件](rules.md)。

`game/kernel/` 是纯内容层：只放内容形状、纯规则与文本渲染，不碰 I/O，除 `errors.ts` 与 `memory/kinds.ts` 两个零依赖常量外不 import 任何游戏模块（由测试守着）；`game/` 根与各领域目录放操作实现、投影、持久化与编排。属性块与玩法规则在 `@ai-trpg/engine`，由服务端与未来的客户端预览共用。玩法与 agent 都可以依赖 kernel，反过来不行。

同名不表示重复：kernel 的 `XX-state.ts` 是状态形状，外层 `XX-state/` 是对该形状的定位、投影与查询；`round`、`affixes`、`passages` 同样按形状与实现分开。

## 契约链

路由 Zod schema 是唯一契约源：导出 OpenAPI、生成 `api-client` 类型，再由 `openapi-fetch` 消费；只有声明 response schema 的路由进入契约，漏写是服务端缺陷。服务端用 Zod 校验与序列化，业务错误统一为 `error` / `message` / 可选 `details`，展示文案由客户端适配层拼；字段与错误码命名归[开发规范](conventions.md)。

读模型各有名字：观看者投影 `ActorView`（按观察者渲染）、感知日志 `ActorLog`（客户端暂不展示）、可用动作 `ViewerAction[]`、舞台名单 `GameStageMap`、控制面全量活状态 `state`（不进页面）。`ActorView` 由服务端 schema 锁字段，`state` 保持 `unknown`；信息差归渲染层，权威与 actor 上下文边界归[信息披露](information-disclosure.md)。

状态不缓存：控制流程基于最近一次 GET，写请求不带状态；回合请求只回作业 id，客户端读作业快照或重读投影。`version` 是变更计数，用于拒绝基于旧视图的决定，条件请求只省带宽；写串行与事件流见[数据库](database.md)。

→ 参见：[根 README](../README.md)

## 实体序号

身份用 UUID；每局另有递增实体序号，只服务于同局实体比较与重复开局复现，不表达叙事顺序、不是外键，换归属时沿用。

→ 参见：[Actor 行动与记忆](actor-actions-memory.md)

## 拉取循环

运行时只有一个驱动：拉取。agent 在回合开始读自己的 memory 与当前状态，规划并提交动作；动作只改状态与事件流，不把结果推回任何上下文，环境变化留到下一次回合才被读到。

- 状态只由拥有它的回合写。
- 推理端只读控制面，只产出结构化后果（如词缀的观察模板），由引擎按观察者渲染分投；不写 actor 记忆、不产出 actor 上下文。
- 事件只追加到对应记忆主体的 memory，不更新状态、不唤醒 agent；跨记忆主体写入只有一个入口。
- actor / stage / world 显式推动；唯一自动的是落账后的追加阶段（词缀、死亡宣布与尸体收尾），只追加、不回滚、不触发另一个 agent。

拉取把主动推会引入的时序、重复消费、跨作用域泄漏与上下文膨胀收敛到回合边界。agent 的 pull 只读自己的 memory 与当前可见环境，不含 `game_messages`（server→web 事件通道）；actor 信息一律走 pull，是[信息披露](information-disclosure.md)不变量成立的前提。

→ 参见：[Actor 行动与记忆](actor-actions-memory.md)

## LLM 层

LLM 是服务端内部依赖，不是客户端 API：浏览器不接触模型名、prompt、tools 或 provider key。LLM 输出是不可信中间数据，经业务校验才能改变状态；provider 错误映射为业务错误，不暴露原始细节。分层见 [LLM 基础组件](llm.md)，结算与推理的先后及失败边界见[词缀](affixes.md)。

→ 参见：[Agent 与工具](agents.md)、[开发期 Agent 工作流](debug-workflow.md)
