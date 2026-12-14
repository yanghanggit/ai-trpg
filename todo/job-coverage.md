# 作业覆盖面

## 请求面还在跑模型

- `POST /games/:game/probe` 同步调 `probeOp`：探针要推理，应按「请求面不跑 LLM」入队，CLI 等终态。
- `POST /games/:game/memory/compact` 同步调 `compactOp`：压缩要推理且有轮数，同样入队。
