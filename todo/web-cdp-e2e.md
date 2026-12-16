# 浏览器 CDP 端到端走查

用现有 `scripts/screenshot.ts` 的 CDP 底座（Node 内置 `fetch` + `WebSocket`，不引入 Puppeteer/Playwright）扩一个持续会话的多步驱动，操作真实 web（非 mock），跑正式玩家流程。

- 驱动形态：临时 profile 启动 headless Chrome，保持同一标签页与 `sessionStorage`；支持输入、点击、拖拽、等待条件、截图与 DOM/控制台/网络断言。
- 流程范围：登录 → 大厅 → 创建/继续/读档 → 局内推进与玩家动作（含换装拖拽）→ 菜单存档与列表 → 回大厅读档 → 退出。
- 等待：按 DOM 可用状态、作业终态与关键请求结束等待，不用固定 sleep。
- 判断：结构与状态断言优先，关键节点截图再配合视觉检查；失败时保存现场截图与日志。
- 清理：测试账号、测试局与快照走 admin 清理。

难点：异步作业与 LLM 回合耗时、dnd-kit 拖拽时序、多层浮窗遮挡、截图波动。
