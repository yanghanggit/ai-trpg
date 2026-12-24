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

- Node.js >= 22；`corepack enable` 启用 pnpm 12（版本由 `packageManager` 固定）。
- 本机 PostgreSQL 14+ 已运行，并安装与主版本匹配的 pgvector；数据库账号需有扩展权限（迁移会执行 `CREATE EXTENSION IF NOT EXISTS vector`）。
- 可选：DeepSeek key（真实回合需要）、Replicate token / 火山方舟 key（`pnpm image`）、Chrome（`pnpm screenshot`）。
- 新机器安装外部软件与生产部署的完整顺序，见[部署](#部署)的「从 0 部署（新机器）」。

## 本地启动

```bash
pnpm install
cp .env.example .env     # 必填：把 DATABASE_URL / TEST_DATABASE_URL 里的 <user> 换成实际数据库账号
pnpm embedding:download  # 首次：预置本地模型缓存，缺文件时 RAG 不可用
createdb ai_trpg_dev     # 已存在则跳过
createdb ai_trpg_test
pnpm db:demo             # 迁移 + 重置 + 种子用户与 demo 数据；想保留旧数据时只跑 db:migrate
pnpm dev
```

`DATABASE_URL` 没有默认值，必须由 `.env` 或进程环境提供。`pnpm dev` 会先生成 API 契约，再并行启动服务端、embedding 服务、Web 与管理后台。测试不给开发库添乱：每个 worker 在 `TEST_DATABASE_URL` 指向的库旁边建一份临时库，自行迁移，跑完收回。

启动后访问终端打印的地址：

- Web：`http://<局域网 IP>:5373/`（Vite 的 Network 地址）
- 管理后台：`http://<局域网 IP>:5375/`（同样监听 `0.0.0.0`，走局域网前先按「局域网访问」加锁）
- API：`http://<局域网 IP>:8787/api/v1/health`

## 局域网访问

服务端与两个前端（web / admin）都监听 `0.0.0.0`；客户端未配置 `VITE_API_BASE_URL` 时按当前页面主机名推导地址，所以用局域网 IP 打开页面就请求同一台机器——不要用 `localhost` 访问另一台机器。IP 变化后以 Vite 输出的 Network（en0）地址为准。需要固定地址时在根 `.env` 设 `VITE_API_BASE_URL=http://<en0 IP>:8787` 并重启；建议路由器做 MAC 绑定。

**管理后台走局域网要先加锁。** 后台自动用 `admin` 账号登录，而 `admin` 能越过局主检查、读全库、删局，所以「同一 Wi-Fi 上谁能打开 5375」就等于「谁是运维」。做法只有两步：根 `.env` 里 `ADMIN_TOKEN=<随便一串>` + `VITE_ADMIN_TOKEN=<同一个值>`，重启 `pnpm dev`。服务端收到运维会话的请求会先比 `x-admin-token`，对不上直接 401（消息里会写该配哪个变量）；普通账号不受影响。命令行验运维侧时用 `pnpm agent:api --username admin --admin-token <同一个值>`，省略口令时读 `ADMIN_TOKEN`。不配口令时只在本机用：把 `apps/admin/vite.config.ts` 的 `host` 改回 `127.0.0.1`，或用防火墙挡住 5375。

macOS 第一次监听 `0.0.0.0` 会弹「允许 node 接受传入连接」，拒绝的话别的设备连不上；也可去「系统设置 → 网络 → 防火墙」放行。

## 环境变量

仓库根只有一份 `.env`，server、embedding 服务、两个前端与脚本共用；变量清单、默认值与注释以 `.env.example` 为准。优先级：进程环境变量 > `.env` > `@ai-trpg/shared` 默认值；`DATABASE_URL` 必须由 `.env` 或进程环境提供，其余变量不建 `.env` 也能用默认值启动。修改 `.env` 后要重启对应进程（Vite 只在启动与构建时读取）。

只有带 `VITE_` 前缀的变量会进入浏览器，密钥不得使用该前缀。

## 常用命令

按用途分组；完整参数见 `package.json` 与各命令的 `--help`。

### 启动开发服务

| 命令                      | 说明                                                       |
| ------------------------- | ---------------------------------------------------------- |
| `pnpm dev`                | 生成契约后并行启动服务端、embedding 服务、客户端与管理后台 |
| `pnpm dev:server`         | 只启动服务端                                               |
| `pnpm embedding:serve`    | 只启动本机 embedding 服务（只监听回环）                    |
| `pnpm embedding:download` | 按配置下载并校验本地 embedding / rerank 模型缓存           |
| `pnpm embedding:check`    | 只读检查本地 embedding / rerank 模型缓存是否齐全           |
| `pnpm dev:web`            | 只启动客户端                                               |
| `pnpm dev:admin`          | 只启动管理后台（独立端口；局域网访问先看「局域网访问」）   |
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

### 部署工具

| 命令 | 说明 |
| --- | --- |
| `pnpm deploy:check` | 只读预检：Node、`.env`、数据库与 pgvector、模型缓存及部署警告 |
| `pnpm deploy:prepare` | 幂等准备：install → migrate → db:check → embedding:download → build |

### 测试

| 命令                  | 说明                                                         |
| --------------------- | ------------------------------------------------------------ |
| `pnpm test:run`       | 单次运行全部测试（部署脚本 + 各端）                          |
| `pnpm test:unit`      | 只跑不碰数据库的用例；没有数据库也能跑完                     |
| `pnpm test:db`        | 只跑依赖 `TEST_DATABASE_URL` 的用例                          |
| `pnpm test:changed`   | 只跑被改动文件波及的用例                                     |
| `pnpm smoke:deepseek` | 真实调用 DeepSeek 的冒烟测试（需要 key，可能产生费用）       |
| `pnpm smoke:jobs`     | 作业队列冒烟测试；使用 `TEST_DATABASE_URL`，不依赖 HTTP/业务 |

### 契约与数据库

| 命令 | 说明 |
| --- | --- |
| `pnpm gen:api` | 重新生成 OpenAPI 与客户端类型；改路由后重启 TS 语言服务 |
| `pnpm db:generate` | 根据 schema 生成 SQL 迁移 |
| `pnpm db:migrate` | 应用数据库迁移 |
| `pnpm db:check` | 检查连接、pgvector 与基础设施表 |
| `pnpm db:demo` | 迁移 + 重置 + 示例 demo 数据 |
| `pnpm db:seed` | 只补开发期三个种子用户，不动业务表 |
| `pnpm db:reset --yes` | 清空登记过的开发表 |

开发期想彻底重来：`DROP SCHEMA drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;` 后重跑迁移与 demo 数据。**`drizzle` schema 里是迁移记录**，只丢 `public` 会让 migrate 以为旧迁移已应用，随后在「表不存在」上失败。

### 内容、提示词与检索

| 命令 | 说明 |
| --- | --- |
| `pnpm check:names` | 检查内置内容包或某一局的名字冲突（`--game <id\|slug>`） |
| `pnpm prompts:list` | 列出进模型上下文的提示词站点；`--check` 核对登记表与源码 |
| `pnpm rag:ingest` | 按内容包同步世界知识到向量库（需 embedding 服务） |
| `pnpm rag:search` | 命令行检索世界知识（需 embedding 服务） |
| `pnpm rag:eval --check` | 跑检索评测与门槛校验（需数据库、embedding 与本地模型） |

### 调试与开发工具

| 命令 | 说明 |
| --- | --- |
| `pnpm agent:game` | 数据库驱动的 agent CLI；建局、分叉、推进、探针、故事与快照 |
| `pnpm agent:api` | 与 agent-game 同名的 HTTP 版；驱动运行中的服务端 |
| `pnpm job` | 后台作业队列 CLI；列表、快照与等待 |
| `pnpm job:worker` | 独立作业 worker；服务端进程内已自带，拆进程时用 |
| `pnpm image` | 图像生成 CLI；generate/edit/batch/list/show/models/check |
| `pnpm screenshot` | 截图前端页面（需先启动 dev，依赖本机 Chrome） |
| `pnpm clean:dev` | 清理开发期临时目录，默认只预览，加 `--yes` 才删 |

## 工具

**Agent CLI**：`agent:game` / `agent:api` 的分工见[架构概览](#架构概览)，边界见 `docs/debug-workflow.md`；子命令以 `--help` 为准。

**两个投影**：`GET /api/v1/games/{game}` 返回客户端读的观看者投影（默认取默认可控角色），`GET /api/v1/games/{game}/state` 返回控制面的全量活状态；`agent:game view` / `agent:api view` 读前者。设计与守卫见 `docs/architecture.md`。

**后台作业**：服务端进程内自带 worker；`pnpm job` 查看队列与等待作业，`pnpm job:worker` 用于把消费拆到独立进程（与进程内形态二选一，不启动 HTTP）。设计与边界见 `docs/background-jobs.md` 与 `docs/game-jobs.md`。

**世界知识检索**：`rag:*` 与主服务经 HTTP 调用独立的 embedding 服务，执行 RAG 命令前先有可用的 embedding 服务（`pnpm embedding:serve` 或 `pnpm dev`；地址与超时见 `.env.example`）；检索先做向量召回与语言无关的 BM25 词法召回，经 RRF 融合后由 rerank 重排。知识随内容包在建局时按需同步，`pnpm rag:ingest` 可用于预同步、改文案或换模型后显式重建。两侧必须使用同一 `EMBEDDING_MODEL` 与 `RERANK_MODEL`；换 embedding 模型或精度后全量重跑 `rag:ingest` 与 `rag:eval --check`，换 rerank 模型只需重跑评测。设计与边界见 `docs/rag.md` 与 `docs/embedding-models.md`。

**图像生成**：`pnpm image` 是独立 CLI，不启动服务端或数据库；子命令、参数与 stdout / stderr、退出码约定以 `--help` 和 `docs/image-generation.md` 为准。生成物默认进 `images/` 并写 meta，`--out` / `--no-meta` 改只写图片字节、不进溯源清单；开发期 web dev server 把仓库根 `images/` 只读挂在 `/images/*`（含 `.meta`），产物不含这段，生产存储另行规划。

**管理后台**：`pnpm dev:admin`（`pnpm dev` 也会一起起）在独立端口起控制面界面，读全知视图：活状态、轨迹、作业、记忆与探针；写操作只有运维关闭与删除一局——推进入口不在后台，回合由玩家端或 CLI 发起。局域网暴露前按「局域网访问」加锁。

**开发期账号**：三个种子用户，名字与默认口令写在 `@ai-trpg/shared`；登录后拿会话令牌，登出撤销。

| 身份 | 用在哪 | 能看什么 |
| --- | --- | --- |
| `developer`（开发者） | `agent:game`、`agent:api` 的缺省值 | 只看自己名下的局 |
| `admin`（运维） | 管理后台固定用它 | 全库的局 + 机器级读数（`/traces`、`/status`） |
| `player`（普通用户） | web 与 mock 的默认用户身份，也可在 `.env` 或 CLI 里显式登录 | 只看自己名下的局 |

默认口令是 `123`，仅用于开发期；上线前替换为正式账号与会话体系。

**页面目录（mock）**：`pnpm dev:mock` 在独立端口起「一屏 × 状态」的直达入口，全部由 fixture 渲染，不进生产构建、不需要服务端；拆屏约定见 `apps/web/src/mock/` 自述。

**截图**：`pnpm screenshot` 默认输出 `var/screenshots/index-1280x900.png`；路径与 `--base`、`--size`、点击 / 悬停 / 按键 / 求值等选项以 `--help` 为准。脚本走 CDP 并等待 React 挂载，找不到 Chrome 时用 `CHROME_PATH` 指定。

**pi 扩展**：`.pi/extensions/` 在 pi 启动时自动加载，提供 `deepseek_search`、`deepseek_fetch`、`vision`，读取 pi 进程环境中的 `DEEPSEEK_API_KEY`。密钥只在根 `.env` 时，用 `set -a; source .env; set +a; pi` 启动；改完扩展要重启 pi。

## 部署

### 从 0 部署（新机器）

外部软件只在开头装一次；仓库内步骤交给 `pnpm deploy:check` / `pnpm deploy:prepare`（`--help` 看参数与边界）：

| 外部依赖 | 要求 | 说明 |
| --- | --- | --- |
| Git | 任意近期版本 | 拉代码 |
| Node.js | >= 22，带 corepack | `corepack enable` 后由 `packageManager` 固定 pnpm 12 |
| PostgreSQL | 14+，已启动 | `createdb ai_trpg_dev`；库在远端时用 psql 建 |
| pgvector | 与 PostgreSQL 主版本匹配 | macOS：`brew install postgresql@17 pgvector`；Debian/Ubuntu：PGDG 源里对应主版本的 `postgresql-17-pgvector`，或用 `postgresql-server-dev-17` 编译。装完用有权限账号预置 `CREATE EXTENSION IF NOT EXISTS vector` |
| embedding / rerank 模型缓存 | 随所配模型与精度变化，以 `pnpm embedding:check` 为准 | 由 `pnpm deploy:prepare`（或 `pnpm embedding:download`）下载；首次需访问 huggingface.co，可换 `HF_ENDPOINT` / `--endpoint` 镜像并配 `HF_TOKEN`；运行时不联网 |
| DeepSeek API key | 玩法需要 | 不配也能起服务，但回合推不下去 |
| Replicate token | 可选 | 只影响 `pnpm image` 出图（海外模型） |
| 火山方舟 API key | 可选 | 只影响 `pnpm image` 出图（`ARK_API_KEY`，国内直连 Seedream） |
| Chrome | 可选，仅开发 | `pnpm screenshot` 用 |

平台与网络：`pnpm install` 要访问 npm registry；`onnxruntime-node` 只有 win32 / darwin / linux 的预编译包且依赖 glibc（Alpine 等 musl 镜像不能直接用）；首次下载模型要访问模型源。`pnpm-workspace.yaml` 的 `allowBuilds` 已放行 `esbuild`、`onnxruntime-node`、`protobufjs`，不要删。在目标平台安装、构建、跑模型，别跨平台拷产物。

1. **配 `.env`**：`cp .env.example .env` 后填 `DATABASE_URL` / `TEST_DATABASE_URL` 与密钥。生产至少还要把 `CORS_ORIGINS` 写成具体来源、按需关 `TRACE_ENABLED`、把 `EMBEDDING_CACHE_DIR` 指向持久目录（目录形状 `<缓存根>/<模型名>/…`，默认在 `apps/embedding/.cache/transformers`）。要暴露管理后台就设 `ADMIN_TOKEN` 与 `VITE_ADMIN_TOKEN` 为同一个值。脚本不创建、不改写 `.env`。
2. **预检**：`pnpm deploy:check` 只读检查 Node、`.env`、数据库连接与 pgvector、模型缓存，并提示密钥、管理员口令、CORS、端口与内存风险；未安装依赖时只跑基础项并提示先安装，装好依赖后再跑一次得到完整结果。
3. **准备**：`pnpm deploy:prepare` 幂等执行 install（`--frozen-lockfile`）→ db:migrate → db:check → embedding:download → build；构建与迁移用到 devDependencies，先别裁。`VITE_*` 在构建时写死，改完要重新 build 而不是重启；API 与页面同源反向代理时，把 `VITE_API_BASE_URL` 设成页面域名并在反代把 `/api/` 转发到服务端。脚本只迁移、不调用 `db:demo` 或 seed，也不启动服务。
4. **起 embedding、同步世界知识**：embedding 服务只读缓存、缺文件直接报错、不联网；默认只监听 `127.0.0.1:8788`，健康检查 `curl http://127.0.0.1:8788/health`。服务同时承载 embedding 与 rerank 模型；建局会按内容包按需同步世界与个人知识，也可先手动同步，改文案或换模型后重跑。

   ```bash
   pnpm --filter @ai-trpg/embedding-service start   # 常驻
   pnpm rag:ingest --seed <内容包名>
   pnpm rag check --seed <内容包名>                 # 可选：对账缺失与过期
   ```

5. **起服务端、托管前端**：默认端口 `8787`，健康检查 `curl http://127.0.0.1:8787/api/v1/health`；生产配置用进程环境变量覆盖 `.env`。`apps/web/dist/` 交给 nginx / Caddy 静态托管并配 SPA 回退。

   ```bash
   pnpm --filter @ai-trpg/server start
   ```

   `pnpm dev` 只用于开发（Vite dev server），不能当生产启动。

6. **账号**：当前只有开发期种子用户（见上「开发期账号」）；内部验收可 `pnpm db:seed` 建账号（口令 `123`），公网部署前必须替换为正式账号与会话体系——这是当前已知的生产前置缺口，不要暴露默认口令。
7. **常驻与容量**：两个常驻进程（embedding 与 server，产物分别在各自 `dist/index.js`）交给 systemd / PM2 之类托管（仓库不带 unit 文件，进程已处理 SIGINT / SIGTERM 优雅关闭），并自行安排 PostgreSQL 备份。embedding 与 rerank 模型按档位预留常驻内存，整机再算 PostgreSQL、业务服务端与余量，建议 ≥4GB；部署按模型档位预留，不做运行时降级。`apps/admin/dist` 也会构建，但后台读全库、能删局，不对外暴露为好；真要放出必须配 `ADMIN_TOKEN` 并在反代层限制来源。

## 文档

- 引擎与系统：[`docs/`](docs/README.md)，从索引进。
- 内容与剧本：与 seed 同目录（如 `apps/server/seeds/dark-fantasy/bell-monastery.md`）。
- 使用与工具链：本文件。
- 进行中的工作与交接：[`todo/`](todo/README.md)，开工前先读，做完一条删一条。
