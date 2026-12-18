# Embedding 与 rerank 模型

embedding 把文本映射成可检索的向量，rerank 对候选条目做精排，两者是[世界知识检索](rag.md)的底座。模型由本机独立服务进程 `apps/embedding` 承载，对主进程暴露 embedding 与 rerank 接口；协议与 HTTP 客户端归 `@ai-trpg/embedding`。换同维度模型或精度只改服务配置，不动回合、检索与入库流程。

## 选型判据

- **语言**：保持多语言检索与重排，避免以后跨语言时被迫换模型；当前短事实以中文为主。
- **池化与查询形态**：查询工具按 `keywords` 而非整句，是因为当前句向量 mean pooling、没有 IDF；换成 CLS pooling 或带查询前缀训练的模型，服务配置与查询写法要一起改。
- **维度与上下文**：维度决定存储与检索成本，换维度要迁移向量列；长上下文只在出现长文档时才用得上。
- **资源**：常驻内存随量化权重增长，重型模型到 GB 级，选型必须匹配部署机器内存。
- **验收**：换 embedding 模型或精度都改变向量空间，必须全量重新 ingest，并用 `rag:eval --check` 跑门槛，不凭个别 case 判断；换 rerank 模型不改变向量空间，只重跑评测。

## Embedding 本地候选

模型在服务进程内经 Transformers.js/ONNX 运行，文件须预先缓存到本地，不联网下载。

| 档位 | 代表模型 | 特点 | 适配代价 |
| --- | --- | --- | --- |
| 当前档 | `multilingual-e5-large` | 1024 维，多语言通用重档，512 token，mean pooling，需 `query:` / `passage:` 前缀；q8 常驻约 2.2GB | 无 |
| 轻量备选 | `paraphrase-multilingual-MiniLM-L12-v2` | 384 维，约 50 语言，512 token，mean pooling；轻、快，中文可用但非专精 | 迁移向量列 |
| 中文加强 | `bge-large-zh-v1.5` | 1024 维，中文强，512 token | 迁移向量列；CLS pooling 与检索指令前缀；常驻内存 GB 级 |
| 多语言长文 | `bge-m3` | 1024 维，100+ 语言，8192 token，另有稀疏/多向量能力 | 迁移向量列；池化适配；常驻内存 GB 级以上 |

以上均有 ONNX/Transformers.js 版本可离线放置；动手前先核对模型仓库的量化文件与池化方式。池化方式与查询/文档前缀由服务配置。

## 重排模型

当前档为 `bge-reranker-v2-m3`（多语言，q8），按 query–条目对打分；与 embedding 同进程、共用缓存根与推理并发队列，模型按需加载。rerank 独立配置模型与精度，均须预置到本地；换 reranker 不改变向量空间。

## 部署约束

embedding 与 rerank 模型常驻内存按档位预留，部署时按目标规格选档，不提供运行时降级或自动回退轻量模型。同一 embedding 模型换精度不会触发过期检查，仍需全量重新 ingest 并跑评测。

## 何时再评估

- 知识库规模变大，或 `rag:eval` 出现漏检；
- 部署规格需要更小的内存档位；
- 出现长文档、跨语言检索需求。

→ 参见：[世界知识检索](rag.md)
