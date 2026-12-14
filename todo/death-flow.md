# 死亡 → 尸体 → 掉落

## 语义不一致

- 运行中的收尾作业不响应取消：`runCorpseJob` / `runAppearanceJob` 拿到 `context` 只报进度，没接 `cancelGuard`，`POST /jobs/:job/cancel` 对它们只是写个标记。
- `settleCorpseTask` 同时「跑三段」与「写终态」，是唯一在推理之外还写状态的事务函数；定要不要拆成 `settleCorpsePhases` + `markCorpseTaskFinished` 由编排组合。
- `settleDeaths` 同时「宣布未宣布的」与「补已宣布未收尾的」，只能靠 `repaired` 返回值区分；定要不要拆成两个函数由 CLI 组合。
- 两个「死亡缺口」同名不同义：`TurnJobResult.incomplete.death` 是名单读取失败，`DeathReport.settlement.*` 是收尾三段缺口；给前者换名。
- `corpse_tasks.status` 没有「执行中」，`pending` 同时表示排队与正在收尾；定要加 `running`，还是文档点明控制台 join `jobs`。
