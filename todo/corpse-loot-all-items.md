# 死亡转移全部道具与一次性搜刮

规则改成：角色死亡后**所有**道具（含武器 / 护甲 / 饰品）都转入掉落道具，且 `loot` 一律整批搬空，不再支持点名 `itemSeqs`。

评估结论：可行，`dropped_items` 与 `actor_items` 同构（含 `affixes` / `components` / `maxTargets` / `participatesInAppearance`），搬运本身不用改表。但直接改会撞上下面几处，先把决策定下来。

## 先定决策（待确认）

1. **尸体外观怎么保留穿戴** → 见「问题 A」。推荐在死亡宣布时冻结 `worn` 快照（存 `appearances.input` 或随尸体任务存一份），尸体外观只读快照。
2. **复活后穿戴** → 见「问题 B」。推荐接受「复活后全部回随身道具、一律不穿着」，不恢复槽位。
3. **给尸体东西** → 见「问题 B」。`give` 指向死亡角色时，要么直接写进掉落道具，要么直接拒绝；现状是写进 `actor_items`，会变成永远搜不到的滞留物。
4. **不可堆叠同名冲突** → 见「问题 C」。推荐放宽 `actor_items` 同 key 只能一行的约束（只对非堆叠大类），否则搜刮可能整批卡死。
5. **是否可「留一部分」** → 见「问题 C」。一次性拿取后无法只取某件、把钥匙 / 证物留在尸体上；确认要这个极简口径。

## 问题

### A. 尸体外观失去穿戴（必须解决）

- `wornForAppearance` 从 `actor.equipment` + `actor.items` 现算（`apps/server/src/game/agents/appearance/prompt.ts`）；装备转走后 `actor_items` 里没有这些行，`equippedItems` 直接跳过不存在的 seq（`item-state/slots.ts`）→ 尸体外观会渲染成「没穿东西」。
- 装备槽若不清理，`equipment` 里会留下指向别表 seq 的悬空引用；若清理，`appearanceKey` 的 `worn` 分量就变了，且尸体外观渲染发生在宣布之后的独立作业里（`corpse-settle.ts`），拿不到死亡瞬间的穿戴。
- 维护重推 `advanceAppearance`（尸体会走 `refreshCorpseAppearance`）读的是当时状态：若期间掉落道具已被搜走，重推会得到另一具「裸尸」外观。
- 设计意图里尸体外观是快照（`docs/appearance.md`：动态那格来自条件，穿戴来自公式）。要么把 `worn` 冻结进快照输入，要么让尸体公式有独立来源，不能让公式读会变的掉落道具。

### B. 装备槽、复活与 `give` 的连带

- 死亡宣布必须同事务清空 `equipment`，并与道具转移一致。
- 复活对账 `restoreDroppedItemsToActor` 只把行并回 `actor_items`：现在会把原本穿着的装备留在槽里继续生效，转移后原槽位信息消失，复活后自然不再穿着——语义变化要写进文档与验收。
- 死亡后的 `give` 仍写进死亡角色的 `actor_items`；该角色不会再行动，也没人走 `loot` 读 `actor_items`，道具实际滞留（只有复活能找回）。与「尸体上的东西都能搜走」直接矛盾。
- `examine` 尸体看到的是 `actor_items`；转移后查看随身道具对尸体恒为空，需确认是否保留 `examine` 尸体这条路。

### C. `loot` 一次拿取的后果

- 现有 `itemSeqs` 校验有三处：`actions/loot.ts`、`player/turn.ts` 的计划前校验、CLI `agent-api/commands/player.ts`（`lootInput`）；另有 `api-client` schema 与生成物要重新生成，工具描述与文档同步删。
- 合并口径 `assertStackableMerge`：可堆叠才合并，不可堆叠同 key 出现第二件整批抛错。装备全是不可堆叠大类，搜刮者身上已有同 key 装备（同款武器 / 护甲 / 饰品）时整批失败，且不能改点名 → 尸体彻底搜不动。需要放宽约束或单件跳过（跳过后尸体会剩东西，与「一次性」冲突）。
- 观察与记忆：`loot` 文案按 `itemNames.join("、")` 一次列出全部；全部装备名进入公共文案、观察 metadata 与舞台记忆，长度与披露面都变大（见 D）。
- 无法只取一部分：留钥匙、留证物、给后面的人留东西这类玩法消失。

### D. 可见性与 UI 变化

- 现状：尸体穿戴只在 `look_stage` 细节里以槽位 + 名字出现（`describeEquipmentBrief`），换装观察不写道具名；其余装备信息走 `examine`。
- 改动后：同舞台观察与 `look_stage` 会直接从 `droppedItems` 列出全部道具（含装备名、外观、种类），等于全员被动可见；`docs/information-disclosure.md` 与 `items.md` 的「谁看见什么」都要改。
- 客户端 `client-view` 里死者 `items` / `equipmentSlots` 变空，尸体页只剩余 `droppedItems`；需检查 web 详情页（`NpcActorDetail` / `ActorBody`）与 mock fixtures。

### E. 文档、内容与测试

- `docs/appearance.md`、`docs/items.md`（转移与搜刮、掉落）、`docs/terminology.md`（特殊道具、掉落道具、背包、死亡收尾）、`docs/database.md` 相关描述。
- 掉落推理提示 `agents/drop/input.ts` 里「不写你原本持有的道具；它们已在死亡时按大类处置」要改口径。
- 报告字段 `DeathSettlement.dropped` 只列掉落阶段写入的材料名，现在「掉落道具」包含全部遗物，命名上要和报告口径分清。
- 种子验收口径：`seeds/dark-fantasy/bell-monastery.md`、`crow-grave.md`、`seeds/hunting-fantasy/woodland-hunting-ground.md` 写明「装备留在随身道具里」。
- 测试假设「装备留随身」：`test/items-and-interactions.test.ts`、`test/drop.test.ts`、`test/actor-status.test.ts`、`test/game-slice.test.ts`、`test/woodland-hunting-ground-loot.test.ts`、`test/corpse-tasks.test.ts`、`test/snapshot-restore.test.ts`、`test/api-game-routes.test.ts`、`test/game-plan.test.ts`。

## 动手顺序（决策定后）

1. 死亡宣布：同事务转全部道具并清 `equipment`；处理 `give` 指向死者。
2. 尸体外观：冻结 `worn` 快照，尸体渲染与维护重推都读快照。
3. 复活：对账只还道具不还原穿戴（文档写清）。
4. `loot`：删 `itemSeqs` 与相关校验、CLI、schema、生成物；解决不可堆叠同 key 冲突。
5. 观察 / 客户端 / 文档 / 种子口径 / 测试一起改。
