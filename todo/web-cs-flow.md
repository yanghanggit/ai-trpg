# 客户端回路

- 做普通动作的提交入口：先 `say`，再衍射 `announce` / `whisper`；一次提交带有序 `actions`（一个非对话动作 + 若干句对话）。
- 浮窗按车道接上正在跑的作业，不只接第一条。
- 做「停止」入口：`features/turns/api.ts` 加 `cancelTurnJob`，浮窗加按钮（挨着进度），顶部提示条放一个小按钮；排队中立刻 `canceled`，执行中一秒内 `canceled`，已进写事务的按 `succeeded` 收尾。
- 把 `useJobStream` 接进浮窗，2s 轮询留作兜底；断线按 `retry` + `since` 重连，收到 `event: close` 不记成失败。
- 做作业历史视图：一局的全部作业、状态、`errorCode`、错误文本、进度、已取消的那条。
- 给 `useActiveTurnJobs` 的 2s 轮询加安静期。
- 把 `runTurnAndWait` 的 120s 客户端超时改成跟作业终态走。
- 真机走查（`pnpm dev`）：建局 → 确认顺位里自己是 `玩家` → 说一句 → 回合中重复提交被拒 → 空过一行 → 推一步数次到 world → 回合中刷新能接上 → 换多舞台种子，A→B 移动后推的是 B。
