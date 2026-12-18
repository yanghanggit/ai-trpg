# Embedding 模型内存占用

## 实测（macOS / Node 22，`q8`，`Xenova/paraphrase-multilingual-MiniLM-L12-v2`）

- 磁盘：`model_quantized.onnx` 113MB + `tokenizer.json` 16MB。
- 进程空启动 RSS 73MB；首次 `embedQuery` 后 RSS 642MB（heapUsed 192MB）；热查询不回落；批量 32 条后 650MB。
- 同进程再加载第二个实例：955MB（多约 300MB）。
- 关 ORT arena / mem pattern / 线程数只降约 13MB，无实质收益。
- 延迟不是问题：热查询约 1.8ms，批量 32 条约 35ms。
- 模型懒加载：agent 没真的调 `query` / `recallSelf` 就不会加载；一旦加载常驻。

## 当前结论（已落地）

- 进程内共享单例 + 推理信号量，见 `refactor/embedding-provider-sharing`；不再每回合新建会话。
- 部署下限按 ≥2GB 内存算：单个 server 进程 + 模型约占 0.7GB 常驻；模型不跨进程共享，当前 worker 在 server 进程内不额外占；同机跑 `rag ingest` 这类一次性命令时，执行期间会临时再占一份。
- 1GB 机器上风险高，要跑就得先解决这块内存。

## 后续可选项（按成本排序）

| 选项 | 做什么 | 何时做 |
| --- | --- | --- |
| A | 维持现状，只在部署文档写明内存下限与「单进程、不拆 worker」 | 现在 |
| B | embedding 拆独立进程或服务，server 只留客户端 | 多实例部署或要压 API 进程内存 |
| C | 换更小的中文模型（如 bge-small-zh 一档）并重跑全量 ingest | 部署内存顶不住且愿意重做评测 |

## 待定

- 目标部署规格（1GB 还是 2GB 以上）→ 定 A 还是 B/C。
- 若走 C，先用 `rag:eval` 验关键词召回，不凭感觉换。
