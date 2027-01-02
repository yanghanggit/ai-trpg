# Pi 运行时能力

调研基线：`@earendil-works/pi-coding-agent` 1.12.0 及其同仓包的 1.1.0 版本线。这一页只记录 Pi 作为开发期 agent 工具时能吃到的两种运行时能力——Durable 与进程通讯——以及它们和本仓的边界。外部产品会变，升级 Pi 后重查本页。

## 包与关系

- `@earendil-works/pi-coding-agent`：终端里的交互式 coding agent，即正在运行的这个进程；会话是本目录分组的 JSONL 树，入口有 TUI、`--mode json` 与 `--mode rpc`。
- `@earendil-works/pi-durable`：独立的 durable agent harness，实验性。两者同仓、版本同步发布，但互不依赖：coding agent 依赖 `pi-agent-core`、`pi-ai`、`pi-mcp`、`pi-tui`、`pi-codemode`，durable 依赖 `pi-ai`、`pi-schema`、`pi-telemetry` 与外部文档状态库。

两者的持久化不是一套东西：durable 用 Harness 下的 Conversation、不可变 Entry、Document 与 Task，每次变更走原子 commit；coding agent 的 session 树只在 CLI 自己手里。用 durable 的包不会自动获得 coding agent 的会话与工具。

## Durable

核心不变式是**先提交、再展示**：对话、模型轮次、工具调用与自定义状态都先落存储，进程凭存储而不是内存重开。

- **任务**是持久状态机，每个阶段结束提交 checkpoint；进程死在阶段中间，重开从上一个 checkpoint 续跑，而不是从阶段内。
- **恢复有收敛**：死在模型请求上的进程把该请求算作一次失败尝试并重试，连续把进程弄崩的任务在 `settings.restartLimit` 处终止，避免崩溃循环。
- **等待不占进程**：任务可 sleep 或等待外部 signal，睡眠状态与截止时间存在任务记录里；宿主可逐出的运行时（如 Cloudflare Durable Object）通过 `onWake` 自己管唤醒。
- **工具即任务**：意图先于 `execute()` 提交；只有声明 replay 安全的工具才会在重开后重跑，否则模型拿到中断的错误结果。
- **存储由宿主选**：内存、SQLite、JSONL。多个进程共看一份 JSONL 时，只读打开要显式声明，否则会去修复写入方正在追加的文件。

## 进程通讯

三条互不替代的通道：

| 通道 | 形态 | 定位 |
| ------------------------------------------ | -------------------------------------- | -------------------------- |
| 内建 RPC（`pi --mode rpc`） | 子进程 stdin/stdout 上的 JSONL | 稳定；父子进程集成、其他语言、IDE |
| 实验性远程会话协议 | length-prefixed CBOR，传输无关 | 实验性；会话发现、订阅、多客户端驱动 |
| MCP | stdio 子进程或 URL 服务 | 工具级对接外部进程 |

- **RPC 是父子管道模型**：父进程拉起 Pi 子进程，stdout 只放协议记录，诊断走 stderr；命令带 `id` 与响应配对，对 prompt 的响应只代表已接受，跑完等 `agent_settled`。分帧按 LF，不能用会额外切 Unicode 分隔符的行读取器。
- **没有内置的进程网格**：两个独立启动的 Pi 不能互相发现或寻址；RPC 的入口永远是拉起自己的那个父进程，需要网格时靠外部 broker。
- **远程会话协议没有随当前 CLI 发货**：协议与客户端、服务端在 `@earendil-works/pi-protocol`、`pi-client`、`pi-server` 三个包里；当前 `pi-coding-agent` 只导出 `.` 与 `./rpc-entry`，CLI 没有服务端入口，装好的 Pi 不能直接当服务端。
- **会话文件共享不是通讯协议**，第三方扩展已在外围补过缺口：Unix socket broker 的多 Pi 网格，以及基于 pi-durable 的持久后台 subagent。

## 与本仓的边界

本仓不依赖 Pi 的任何运行时包，Pi 只作为开发期工具出现在 `.pi/`；后台持久化是自建的 PostgreSQL 队列，语义与命名归它自己。评估把 Pi Durable 或其协议用进产品时，先解决两套持久化与「作业」「任务」的边界，不并行引入。

→ 参见：[后台作业队列](background-jobs.md)、[开发期 Agent 工作流](dev-workflow.md)
