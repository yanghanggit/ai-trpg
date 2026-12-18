# AI TRPG

AI 驱动的 RPG 框架：名字沿用 trpg，但做的是引擎而不是一套跑团规则。框架层内容无关，只提供世界、舞台、actor、道具、记忆、检索等通用机制；具体故事以内容包（`World` + 知识库）注入，开发期内置内容包由 `apps/server/seeds/` 提供，外部内容走同一契约。

TypeScript monorepo，Fastify 服务端 + React 客户端，共享 OpenAPI 契约。

技术栈：Node.js 22 / TypeScript / pnpm workspaces / Fastify / React + Vite。

## 架构概览

```text
PostgreSQL（唯一状态真相）
        ↑
game/（玩法、结算、持久化原语）
        ↑
game-ops/（唯一业务编排层）
   ↑                         ↑
routes/（HTTP 传输）    cli/agent-game/（进程内直连）
   ↑
HTTP API 契约（OpenAPI + 会话 + 作业队列）
   ↑                         ↑
web（正式玩家客户端）    cli/agent-api/（开发期 HTTP 客户端/验收工具）
```

web、`agent:api`、`agent:game` 共享同一套 `game-ops` 编排与 `game` 业务层，差别在入口与用途：

- **web**：正式玩家客户端，负责页面交互、浏览器编排与会话令牌。
- **agent:api**：开发期 HTTP CLI，走与 web 相同的接口、鉴权和作业链路；只用它就能按客户端思路跑通完整玩家流程，是业务级验收工具。
- **agent:game**：开发期进程内 CLI，直连 `game-ops` 与数据库，用于玩法内核、开发和运维调试，不经过 HTTP 与会话。

仅用 `agent:api` 无法复现的玩家业务流程，通常意味着正式客户端的 API 或服务端链路也存在缺口；web 额外需要验证的只有页面交互本身。

## 环境要求

- Node.js >= 22
- pnpm 12（`corepack enable`，版本由 `packageManager` 固定）
- 本机 PostgreSQL 14+，并安装与版本匹配的 pgvector 扩展

数据库账号需要有扩展权限：迁移会自动执行 `CREATE EXTENSION IF NOT EXISTS vector`。

## 本地启动

```bash
pnpm install
cp .env.example .env   # 可选：需要 LLM key、数据库或固定服务端地址时
createdb ai_trpg_dev   # 已存在则跳过
createdb ai_trpg_test
pnpm db:migrate
pnpm db:demo
pnpm dev
```

`pnpm dev` 会先离线生成 API 契约，再并行启动服务端与客户端。数据库连接串在根 `.env` 的 `DATABASE_URL`；测试不给开发库添乱：每个 worker 在 `TEST_DATABASE_URL` 指向的库旁边建一份临时库，自行迁移，跑完收回。

启动后访问终端打印的地址：

- Web：`http://<局域网 IP>:5373/`（Vite 的 Network 地址）
- 管理后台：`http://<局域网 IP>:5375/`（同样监听 `0.0.0.0`，走局域网时**务必**配 `ADMIN_TOKEN`）
- API：`http://<局域网 IP>:8787/api/v1/health`

## 局域网访问

服务端与两个前端（web / admin）都监听 `0.0.0.0`；客户端未配置 `VITE_API_BASE_URL` 时按当前页面主机名推导地址，所以用局域网 IP 打开页面就请求同一台机器——不要用 `localhost` 访问另一台机器。IP 变化后以 Vite 输出的 Network（en0）地址为准。需要固定地址时在根 `.env` 设 `VITE_API_BASE_URL=http://<en0 IP>:8787` 并重启；建议路由器做 MAC 绑定。

**管理后台走局域网要先加锁。** 后台自动用 `admin` 账号登录，而 `admin` 能越过局主检查、读全库、删局，所以「同一 Wi-Fi 上谁能打开 5375」就等于「谁是运维」。做法只有两步：根 `.env` 里 `ADMIN_TOKEN=<随便一串>` + `VITE_ADMIN_TOKEN=<同一个值>`，重启 dev。服务端收到运维会话的请求会先比 `x-admin-token`，对不上直接 401（消息里会写该配哪个变量）；普通账号不受影响。命令行验运维侧时用 `agent:api --username admin --admin-token <同一个值>`，省略口令时读 `ADMIN_TOKEN`。不配就只能在本机用——把 `apps/admin/vite.config.ts` 的 `host` 改回 `127.0.0.1`。

macOS 第一次监听 `0.0.0.0` 会弹「允许 node 接受传入连接」，拒绝的话别的设备连不上；也可去「系统设置 → 网络 → 防火墙」放行。

## 环境变量

仓库根只有一份 `.env`，server 与 web 共用；变量清单、默认值与注释以 `.env.example` 为准。优先级：进程环境变量 > `.env` > `@ai-trpg/shared` 默认值，不建 `.env` 也能用默认值启动。修改 `.env` 后必须重启 dev，Vite 只在启动时读取环境变量。

只有带 `VITE_` 前缀的变量会进入浏览器，密钥不得使用该前缀。

## 常用命令

按用途分组；完整参数见 `package.json` 与各命令的 `--help`。

### 启动开发服务

| 命令                      | 说明                                                       |
| ------------------------- | ---------------------------------------------------------- |
| `pnpm dev`                | 生成契约后并行启动服务端、embedding 服务、客户端与管理后台 |
| `pnpm dev:server`         | 只启动服务端                                               |
| `pnpm embedding:serve`    | 只启动本机 embedding 服务（只监听回环）                    |
| `pnpm embedding:download` | 按配置下载并校验本地 embedding 模型缓存                    |
| `pnpm dev:web`            | 只启动客户端                                               |
| `pnpm dev:admin`          | 只启动管理后台（独立端口，只监听本机）                     |
| `pnpm dev:mock`           | 只启动页面目录（mock，独立端口）；不需要服务端与数据库     |

### 校验与构建

| 命令                  | 说明                                                          |
| --------------------- | ------------------------------------------------------------- |
| `pnpm typecheck`      | 生成契约后逐包 tsc                                            |
| `pnpm typecheck:fast` | 跳过契约生成直接跑 tsc；只在改的是实现而不是契约时用          |
| `pnpm lint`           | Biome + 端口 / mock / 客户端范围守卫 + Markdown 检查          |
| `pnpm format`         | Biome + Markdown 格式化                                       |
| `pnpm build`          | 生产构建（embedding 服务 + 服务端 + Web + 管理后台）          |
| `pnpm verify`         | install → 契约 → typecheck → lint → 测试 → 构建（不启动服务） |
| `pnpm pipeline`       | `verify` 通过后直接进入 `pnpm dev`                            |

### 测试

| 命令                  | 说明                                                         |
| --------------------- | ------------------------------------------------------------ |
| `pnpm test:run`       | 单次运行全部测试（embedding 服务 + 服务端 + Web + 管理后台） |
| `pnpm test:unit`      | 只跑不碰数据库的用例；没有数据库也能跑完                     |
| `pnpm test:db`        | 只跑依赖 `TEST_DATABASE_URL` 的用例                          |
| `pnpm test:changed`   | 只跑被改动文件波及的用例                                     |
| `pnpm smoke:deepseek` | 真实调用 DeepSeek 的冒烟测试（需要 key，可能产生费用）       |
| `pnpm smoke:jobs`     | 作业队列冒烟测试；使用 `TEST_DATABASE_URL`，不依赖 HTTP/业务 |

### 契约与数据库

| 命令                  | 说明                                               |
| --------------------- | -------------------------------------------------- |
| `pnpm gen:api`        | 重新生成 OpenAPI 与客户端类型                      |
| `pnpm db:generate`    | 根据 schema 生成 SQL 迁移                          |
| `pnpm db:migrate`     | 应用数据库迁移                                     |
| `pnpm db:check`       | 检查数据库连接与基础设施表                         |
| `pnpm db:demo`        | 迁移 + 重置 + 示例 demo 数据                       |
| `pnpm db:seed`        | 只补开发期三个种子用户，不动业务表                 |
| `pnpm db:reset --yes` | 清空登记过的开发表                                 |

### 内容与提示词

| 命令                | 说明                                                     |
| ------------------- | -------------------------------------------------------- |
| `pnpm check:names`  | 检查内置内容包或某一局的名字冲突（`--game <id\|slug>`）  |
| `pnpm prompts:list` | 列出进模型上下文的提示词站点；`--check` 核对登记表与源码 |

### 调试与开发工具

| 命令              | 说明                                                       |
| ----------------- | ---------------------------------------------------------- |
| `pnpm agent:game` | 数据库驱动的 agent CLI；建局、分叉、推进、探针、故事与快照 |
| `pnpm agent:api`  | 与 agent-game 同名的 HTTP 版；驱动运行中的服务端           |
| `pnpm job`        | 后台作业队列 CLI；列表、快照与等待                         |
| `pnpm job:worker` | 消费持久作业队列；需先注册业务作业                         |
| `pnpm image`      | 图像生成 CLI；generate/edit/batch/list/show/models/check   |
| `pnpm screenshot` | 截图前端页面（需先启动 dev，依赖本机 Chrome）              |
| `pnpm clean:dev`  | 清理开发期临时目录，默认只预览，加 `--yes` 才删            |

## 工具

**Agent CLI**：`agent:game` / `agent:api` 的分工见[架构概览](#架构概览)，边界见 `docs/debug-workflow.md`；子命令以 `--help` 为准。

**图像生成**：`pnpm image` 是独立 CLI，不启动服务端或数据库。stdout 只放结果：默认人类可读摘要，加 `--json` 输出稳定结构供 agent 消费；失败时 stdout 为空，错误以 `{ ok: false, error }` 写到 stderr（与日志同级）。退出码 0 成功、1 失败。生成物默认进 `images/` 并写 meta；`--out` / `--no-meta` 只写图片字节、不写 meta，也不进 `list`，用于示意图这类不需要溯源的出图。设计与边界见 `docs/image-generation.md`，子命令与参数以 `--help` 为准。开发期 web dev server 把仓库根 `images/` 只读挂在 `/images/*`（含 `.meta`），方便页面直接看图；产物不含这段，生产存储另行规划。

**后台作业**：`pnpm job` 查看队列，`pnpm job:worker` 消费作业；HTTP 接入前都是独立工具，设计与边界见 `docs/background-jobs.md`。

**世界知识检索**：`rag:*` 与主服务经 HTTP 调用独立的 embedding 服务，执行 RAG 命令前先 `pnpm embedding:serve`；设计与边界见 `docs/rag.md` 与 `docs/embedding-models.md`。

**两个投影**：`GET /api/v1/games/{game}` 返回客户端读的观看者投影（默认主角视角），`GET /api/v1/games/{game}/state` 返回控制面的全量活状态；`agent:game view` / `agent:api view` 读前者。设计与守卫见 `docs/architecture.md`。

**管理后台**：`pnpm dev:admin`（`pnpm dev` 也会一起起）在独立端口起控制面界面，读的是全知视图：活状态、轨迹、作业、记忆与探针；写操作只有运维关闭与删除一局——推进入口不在后台，回合由玩家端或 CLI 发起。它只监听本机。

**开发期账号**：三个种子用户，名字与默认口令写在 `@ai-trpg/shared`；登录后拿会话令牌，登出撤销。

| 身份 | 用在哪 | 能看什么 |
| --- | --- | --- |
| `developer`（开发者） | `agent:game`、`agent:api` 的缺省值 | 只看自己名下的局 |
| `admin`（运维） | 管理后台固定用它 | 全库的局 + 机器级读数（`/traces`、`/status`） |
| `player`（玩家） | web 与 mock 的玩家身份，也可在 `.env` 或 CLI 里显式登录 | 只看自己名下的局 |

默认口令是 `123`，仅用于开发期；上线前替换为正式账号与会话体系。

**页面目录（mock）**：`pnpm dev:mock` 在独立端口起一个入口，按「一屏 × 状态」列出可直达的深链接，全部由 fixture 渲染：入口流程按层拆屏（登录、大厅、新游戏、继续、读取旧存档，按钮都不跳局内），局内页按剧本各占一屏。它不进生产构建，也不需要服务端；约定由 `apps/web/src/mock/` 自述。

**截图**：`pnpm screenshot` 默认输出 `var/screenshots/index-1280x900.png`，可用 `--size`、`--base`、`--click` 覆盖（`--click` 可点按钮与折叠面板的 `summary`，`--hover` 把指针移到某个元素上，用来截悬停才出现的提示与菜单）；脚本走 CDP 并等待 React 挂载，找不到 Chrome 时用 `CHROME_PATH` 指定。

**pi 扩展**：`.pi/extensions/` 在 pi 启动时自动加载，提供 `deepseek_search`、`deepseek_fetch`、`vision`，读取 pi 进程环境中的 `DEEPSEEK_API_KEY`。密钥只在根 `.env` 时，用 `set -a; source .env; set +a; pi` 启动；改完扩展要重启 pi。

## 排错

| 现象                                                | 处理                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| `EADDRINUSE`                                        | 结束占用进程，或修改 `.env` 的 `PORT` / `EMBEDDING_PORT`                  |
| 页面无法连接服务端                                  | 确认 `pnpm dev:server` 已启动；检查 `VITE_API_BASE_URL` 是否指错 IP       |
| 浏览器报 CORS                                       | 开发期用 `CORS_ORIGINS=*`；生产环境填页面来源（协议 + 主机 + 端口）       |
| 局域网其它设备访问不了                              | 确认 `HOST=0.0.0.0`，放行防火墙，使用 en0 地址而不是 VPN 地址             |
| `Cannot find module '@ai-trpg/api-client'` 类型缺失 | 运行 `pnpm gen:api`                                                       |
| 修改 `.env` 后 Web 没变化                           | 重启 `pnpm dev:web`                                                       |
| 修改路由后客户端类型没更新                          | 运行 `pnpm gen:api` 并重启 TypeScript 语言服务                            |
| 缺少 embedding 模型文件                             | 运行 `pnpm embedding:download` 或拷贝缓存后重启 embedding 服务            |
| embedding 服务不可达 / 调用超时                     | 确认 embedding 服务已启动；核对 `EMBEDDING_SERVICE_URL` 与超时配置        |
| `model_mismatch` / 响应模型不一致                   | 服务端与 embedding 服务使用同一 `EMBEDDING_MODEL`，改完重启两侧           |
| 换模型或精度后检索异常                              | 全量重跑 `pnpm rag:ingest` 与 `pnpm rag:eval --check`；精度不触发过期检查 |

开发期想彻底重来：`DROP SCHEMA drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;` 后重跑迁移与 demo 数据。**`drizzle` schema 里是迁移记录**，只丢 `public` 会让 migrate 以为旧迁移已应用，随后在「表不存在」上失败。

## 部署

`pnpm install --frozen-lockfile && pnpm build`。除 PostgreSQL 外，生产启动两个常驻进程：

- **Embedding 服务**：`pnpm --filter @ai-trpg/embedding-service start`（产物 `apps/embedding/dist/index.js`）。模型文件须先预置到本机缓存：`pnpm embedding:download` 下载或直接拷贝缓存目录；服务只读缓存、缺文件直接报错、不联网。默认只监听 `127.0.0.1:8788`，健康检查 `curl http://127.0.0.1:8788/health`。当前 `multilingual-e5-large` q8 常驻约 2.2GB，整机按保留 PostgreSQL、业务服务端与余量选配，建议 ≥4GB；部署时按模型档位预留，不做运行时降级。
- **业务服务端**：`pnpm --filter @ai-trpg/server start`（产物 `apps/server/dist/index.js`）。`apps/web/dist/` 交给 nginx / Caddy 静态托管。生产配置用进程环境变量覆盖 `.env`；`VITE_API_BASE_URL` 在构建时写入前端，API 与页面同源反向代理时设为页面域名并把 `/api/` 转发到服务端。生产环境 `CORS_ORIGINS` 填具体来源。健康检查 `curl http://127.0.0.1:8787/api/v1/health`。

## 文档

- 引擎与系统：[`docs/`](docs/README.md)，从索引进。
- 内容与剧本：与 seed 同目录（如 `apps/server/seeds/dark-fantasy/bell-monastery.md`）。
- 使用与工具链：本文件。
- 进行中的工作与交接：[`todo/`](todo/README.md)，开工前先读，做完一条删一条。
