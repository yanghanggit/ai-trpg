# 国内图像 provider：火山方舟（Seedream）

目标：在 `providers/` 下新增一个国内可直连的 `ImageProvider`（火山方舟 Seedream），
覆盖文生图 + 图生图（多参考图），与现有 Replicate provider 并存，由 `service.ts` 按模型路由。
领域层、CLI 保持 provider 无关。

分支：`feat/imagegen-ark-provider`

外部前置（人工）：注册火山引擎 → 开通方舟 → 模型广场开通 Doubao-Seedream-5.5 → 在「模型详情 / 快捷 API 接入」
里创建 API Key，写入 `.env` 的 `ARK_API_KEY`（`.env` 不入库）。Base URL：`https://ark.cn-beijing.volces.com/api/v3`。

已定：**只接 Seedream 5.5**（控制台只看到 5.5，未开 4.0）。影响：无 4k 档（5.5 上限 2K）、
无 `sequential_image_generation` 参数、参考图上限 10 张。后续需要 4k / 组图再在模型广场开 4.0 补条目。

参考文档（2026-12 复核）：

- 图片生成 API：https://docs.volcengine.com/docs/82379/1541523
- 图片生成教程（能力对比表）：https://docs.volcengine.com/docs/ark/image-generation-tutorial

## 步骤

| # | 做什么 | 触发 |
| --- | --- | --- |
| 1 | 新增 `apps/server/src/imagegen/providers/volcengine.ts`：`PROVIDER_ID="ark"`、`API_TOKEN_ENV="ARK_API_KEY"`、模型目录、单次 `POST /images/generations` 调用、响应/错误归一化 | 现在 |
| 2 | 模型条目：`seedream-5-5`（模型 ID 以控制台「模型详情」显示为准，文档值 `doubao-seedream-5-5-261028`；10 参考图，1k/2k，png/jpeg）；`watermark:false` 写进 `fixedInputs` | 现在 |
| 3 | `providers/index.ts` 注册 `createArkProvider()`；`env.ts` 加 `ARK_API_KEY`；`.env.example`、`README.md` 同步 | 现在 |
| 4 | 测试：新增 `apps/server/test/imagegen-ark-provider.test.ts`（请求体字段、size 换算、多图 data URL、错误映射、水位线）；扩展 `imagegen-boundary.test.ts` 把 `ark/volcengine/seedream/doubao` 纳入「只准出现在 providers」 | 现在 |
| 5 | 真机连通性验证：`pnpm image --check`（或等价命令）跑通文生图 + 单图编辑 + 多图编辑各一次，核对无「AI 生成」水印、落盘文件元信息 | 拿到 `ARK_API_KEY` 后 |
| 6 | 决定默认模型：`config.ts` 的 `defaultModel` 是否从 `nano-banana` 切到 `seedream-5-5`（`nano-banana` 条目保留不动） | 真机验证通过后 |

## 待定

- `size` 下发策略：① `resolution × aspectRatio` 查官方像素参考表 → 显式 `"WxH"` + prompt 追加比例提示（确定性好）；
  ② 只传档位 `"1K"/"2K"/"4K"` 让模型自己判断比例。默认按 ①，越界时回退 ②。
- `resolution` 枚举缺 `1.5K`：Seedream 支持但 `imageResolutionSchema` 只有 `1k|2k|4k`。
  v1 在 spec 里忽略 1.5K，不动领域枚举。
- 模型 ID 带日期后缀、会随版本滚动：先在 spec 里写死并注释，是否增加 env 覆盖待观察。
- `resolution: "4k"` 对 5.5 会被能力校验明确拒绝（模型不支持）；将来开 4.0 才有 4k。
- 是否需要第二个国内 provider（阿里云百炼 Qwen-Image / 万相，异步任务协议）作兜底或低成本档。
