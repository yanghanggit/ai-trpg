# 云服务器部署

目标：一台云主机上跑起生产形态，公网域名能登录、开局、推回合。家里电脑不参与（家用 wifi 后是 NAT，还要碰端口转发 / CGNAT / 常开，已否；内网穿透只当临时备选）。

## 前置结论

- **正式账号体系是硬阻塞**：现在只有开发期种子账号、默认口令 `123`，`admin` 自动登录且能读全库、删局；没有注册、改密、限流。替换之前只能在外面套访问控制（反代 Basic Auth 或安全组白名单），并且管理后台不放出公网。
- 机器：x86_64 + glibc 的 Ubuntu LTS（Alpine / musl 不行，`onnxruntime-node` 无预编译包）；内存 ≥ 4GB（embedding / rerank 常驻），2 vCPU、40GB+ 盘。安全组只开 22 / 80 / 443，服务端、embedding 与数据库端口只听回环。
- 国内云主机 + 域名对外走 80 / 443 需要 ICP 备案，未备案会被阻断；不备案就用香港 / 海外节点，代价是 DeepSeek 与模型源的网络体验。
- `pnpm dev` 只用于开发，生产走 build 产物；`VITE_API_BASE_URL` 是构建期写死的，改域名要重新 build。

## 步骤

1. 装外部依赖：Node 22 + `corepack enable`、PostgreSQL 14+ 与主版本匹配的 pgvector（PGDG 源）、`git`、Caddy。
2. `createdb ai_trpg_dev`，预置 `CREATE EXTENSION IF NOT EXISTS vector`。
3. 配生产 `.env`：`DATABASE_URL`、`DEEPSEEK_API_KEY`、`CORS_ORIGINS=https://<域名>`、`VITE_API_BASE_URL=https://<域名>`、`HOST=127.0.0.1`、`EMBEDDING_CACHE_DIR` 指持久目录；管理后台真要放才配同值的 `ADMIN_TOKEN` / `VITE_ADMIN_TOKEN`。
4. `pnpm deploy:check` → `pnpm deploy:prepare`（install → migrate → 校验库 → 下模型 → build）。
5. systemd 托管两个常驻进程：embedding 服务与 server（仓库不带 unit 文件，自己写；两者都已处理 SIGINT / SIGTERM）。
6. `pnpm rag:ingest --seed <内容包名>` 同步知识库，`pnpm rag check --seed <内容包名>` 对账。
7. Caddy 反代：托管 `apps/web/dist`（SPA 回退）、`/api/` 反代到本机服务端端口（见 `packages/shared/src/index.ts`）、自动 HTTPS。
8. 公网验证：域名打开页面、登录、开局、推一回合（DeepSeek 有额度）；确认服务端、embedding 与数据库端口从外面连不上。
9. 善后：PostgreSQL 定期 `pg_dump`（仓库无备份脚本）；留意 `var/trace/` 增长与 DeepSeek 并发额度。

## 待定

- 域名、是否备案、选哪家云与规格。
- 账号方案：自建注册 / 改密，还是先靠反代访问控制撑到有正式账号体系。
- 管理后台是否上线（倾向不上线；要上就加口令并限制来源）。
