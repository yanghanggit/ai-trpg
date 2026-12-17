# LLM 请求并发限流（本期：单 key）

只按解析后的 apiKey 限制同时在飞的 completion 请求数，本进程有效；设计意图与演进边界见 `docs/llm.md`「并发与限流」。

- `llm` 加一个 abort-aware 的 FIFO 信号量：并发上限、等待队列、取消摘队、`finally` 释放。
- `DeepSeekClient.complete` 解析 key 后按 key 取槽，只包 `fetch` 一次请求；请求超时从拿到槽位后起算。
- 排队期间 `request.signal` abort 时移出队列，按取消原样抛出。
- `DEEPSEEK_MAX_CONCURRENCY` 进 env 校验（正整数），默认 4；限流器按 client 实例持有。
- 日志 / trace 区分排队耗时与模型耗时，能看出队列深度。
- 补单测：并发不超上限、FIFO、取消摘队、异常路径释放、超时不含排队。
