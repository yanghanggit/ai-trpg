# 死亡 → 尸体 → 掉落

## 语义不一致

- `settleCorpseTask` 同时「跑三段」与「写终态」；定要不要拆成 `settleCorpsePhases` + `markCorpseTaskFinished` 由编排组合。
- `settleDeaths` 同时「宣布未宣布的」与「补已宣布未收尾的」，只能靠 `repaired` 返回值区分；定要不要拆成两个函数由 CLI 组合。
