# 国内图像 provider：火山方舟（Seedream）

已落地：`providers/ark.ts`（`seedream-5-5`，文生图 + 10 张参考图编辑，1k/2k，png/jpg，
默认 `watermark:false`）、注册表 / env / `.env.example` / 测试 / 边界测试，另跑通真机文生图与图生图各一次。
分支：`feat/imagegen-ark-provider`。

还差：

| # | 做什么 | 触发 |
| --- | --- | --- |
| 1 | 定 `config.ts` 的 `defaultModel`：现在是 `nano-banana`，国内开箱即用是否改成 `seedream-5-5`（`nano-banana` 条目保留） | 要切默认之前 |
| 2 | 需要 4K / 组图时：控制台开 Seedream 4.0，在 `MODELS` 追加一条（14 参考图、含 `4k`、`sequential_image_generation:"disabled"`） | 有 4K / 组图需求 |
| 3 | 模型 ID 带日期后缀会滚动；升级时改 `MODELS[0].ref`（或加 env 覆盖） | 收到下线 / 换代通知 |
| 4 | 把聊过天的 `ARK_API_KEY` 在控制台重建（仓库 `.env` 同步替换） | 随手做 |

待定：

- `resolution` 枚举缺 `1.5K`：Seedream 支持但 `imageResolutionSchema` 只有 `1k|2k|4k`，v1 忽略。
- 是否需要第二个国内 provider（阿里云百炼 Qwen-Image / 万相，异步任务协议）作兜底或低成本档。
- 显式 `width/height` 目前直接当 `size` 下发并校验像素区间；`size` 表取文档 1K/2K 参考值，非 4.0 的 4K。
