# var/ 运行期产物统一按局归档

`var/` 下按局写入的产物品类应统一为 `var/<kind>/<user>/<gameSlug>/`，并把认领条件从「只看 slug」改为「用户名 + slug」。slug 只在 owner 内唯一（`games_owner_slug_unique`），现状会让不同 owner 的同名 slug 互相覆盖或认领。

## 目录统一

- `snapshots/`：已是 `<user>/<game>/<snapshotId>/`，只需补 `SNAPSHOTS_DIR_ENV` 常量与读取方式，布局不动。
- `memories/`：`<gameSlug>/` → `<user>/<gameSlug>/`；`dumpMemory` 的 `out` 显式目录分支保持原样，自动目录带用户名。
- `trace/`：`<gameSlug>/<YYYYMMDD>.jsonl` → `<user>/<gameSlug>/<YYYYMMDD>.jsonl`。写入需要用户名（从局归属取，随 trace context 带下）；`listTraceFiles`、轨迹查询与后台/CLI 阅览器按「用户 + slug」识别目录，展示仍用 slug。
- `stories/`：平铺 `<时间>_<gameSlug>.md` → `<user>/<gameSlug>/<时间>.md`；清单/读取直接按目录归属，不再解析 Markdown 头里的 slug 跨目录认领；`dumpStory` 接收用户与局 slug 目录；文件头仍保留 slug 信息做可读元数据。
- `prompts/`：`<时间>_<世界名>_<内容版本>/` → `<user>/<gameSlug>/<时间>_<世界名>_<内容版本>/`；清单/读取只在该局目录下按 manifest 认领；manifest 仍记局 slug，目录已是归属来源。
- `screenshots/`：页面截图不按局归档，保持 `var/screenshots/<页面slug>-<宽x高>.png`。

## 其他收口

- 环境变量常量统一为 `*_DIR_ENV`：`snapshot.ts` 补 `SNAPSHOTS_DIR_ENV`；`trace.ts` 的 `ENV_TRACE_DIR` 改为 `TRACE_DIR_ENV`（同步测试引用）；其余三处已一致。
- `var/e2e/`：全仓无写入者，从 `scripts/clean-dev.ts` 的 `VAR_TARGETS` 与 `docs/conventions.md` 的目录清单删掉。
- 文档同步：`docs/conventions.md` 的运行期目录说明；`docs/debug-workflow.md` 若涉及具体路径改为新布局；`docs/naming.md` 若受影响同批改。按 `docs/README.md` 写作约束整体压缩受影响段落。
- 路由与后台文案同步：`routes/games.ts` 的快照/故事/prompt 描述，后台快照/故事/prompt 页面的路径提示（代码生成 schema 后重新 `pnpm gen:api`）。

## 本地清理（不入库）

删除代码已不再读写的遗留目录：`var/worlds/`、`var/archive/`、`var/imagegen-check/`、`var/backup/`（`var/` 按契约可丢；若备份仍需保留则移出 `var/`）。

## 验证

`pnpm typecheck:fast`、`pnpm gen:api`、服务端/后台/网页测试、`node .pi/skills/docs-writing/scripts/check-docs.mjs`、`node .pi/skills/engine-terms/scripts/check-terms.mjs`、`pnpm lint:md`。
