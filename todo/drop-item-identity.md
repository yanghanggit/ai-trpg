# 尸体掉落物的同名与身份

现状：`addActorMaterials`（`apps/server/src/game/persistence/items.ts`）在写入掉落材料时靠同名匹配，四种情况都靠 `skipped` 静默丢弃，模型产出的条目可能悄悄消失，调用方也无从区分原因。

- 同名合并：尸体背包已有同名 `material` 且签名一致，`count` 并入旧行。
- 同名非材料：尸体背包已有同名道具但不是材料（如生前的武器与掉落的同名材料），整条跳过。
- 同名不同签名：已有同名 `material` 但描述 / 来源不同，判定为不同道具后整条跳过。
- 全局名冲突：名字已被本局世界的其它道具占用（`findGlobalNameConflict`），整条跳过。

要决定并落地的方向（先写结论，再动手）：

- 先定掉落物身份：材料名是否还作为唯一键，是否改为按生成键 / ID 落行，不再用名字匹配身份。
- 再定同名策略：同名同签名彻底并堆叠；同名异签名改为显式新建 / 改名 / 拒绝反馈，不再静默跳过。
- 再定与背包内非材料、全局道具重名的处理：要么在推理输入里告知已占用名并在校验期拒绝重试，要么落库时唯一化命名，不允许无声丢失。
- 修正 `DropOutcome` / `addActorMaterials` 的返回值与日志，让 `skipped` 不再是唯一出口；同步 `docs/items.md` 的掉落语义与测试（含鼠王踩尸体掉落场景）。

入口：`apps/server/src/game/persistence/items.ts`（`addActorMaterials`）、`apps/server/src/game/agents/drop/tool.ts`（`parseDrops`）、`apps/server/src/game-ops/deaths/task.ts`（`writeDrops`）。
