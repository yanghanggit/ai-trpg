# 管理后台

- 把「能看什么」的判定收进一处：`requireGameAccess` 与 `listGamesOp` 现在各写一次 `isAdmin`。
- 做跨局 `GET /jobs` 作业总览与「取消作业」入口：后台不推进，这里是唯一能看到在跑回合的地方。
- 做会话令牌 + `users.role`，落地时删掉 `apps/server/src/identity.ts` 的名单。
- 故事总结改入队（先定「故事算不算一次回合」）。
- 多节点汇总：`/status` 只描述当前进程，后台只连一个 `VITE_API_BASE_URL`。
- 系统提示词导出加两份比对（先定比哪一层：world / 职能 / 舞台 / 角色）。
- 顺位面板上补 `dialogueBlocked` 徽标。
- 给 `StageNode` 加本遍的演员摘要（`worldFlow` 只算人数与「轮到」）。
