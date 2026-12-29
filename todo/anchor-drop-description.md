# 删除锚点 description

分支：`feat/freeze-anchor-look`

口径：锚点只保留冻结外观 `look` 与可变现状 `situation`，彻底删掉 `description`；`item.description` 不变。`update_anchor` 仍按完整快照（`name` 必填，`situation` 省略或空串清空）。旧局与旧快照里的锚点 `description` 直接丢弃，不做数据迁移；内容 schema 用 `.strict()`，旧内容带该字段会被拒。

## 代码

- [ ] `apps/server/src/game/kernel/stage-anchor.ts`、`actor-action.ts`：去掉锚点 `description`，更新注释。
- [ ] `apps/server/src/game/agents/stage-turn/{tools,anchors,arbitrate,prompt}.ts`：删掉 `description` 参数、解析、写入、渲染与提示词规则；通道口拒绝文案只提改名与现状。
- [ ] `apps/server/src/game/world-definition/{types,schema,invariants}.ts`：删掉锚点 `description` 字段与泄漏检查；`situation` 仍进舞台面守卫。
- [ ] 状态与持久化：`game-state.ts`、`persistence/stages.ts`、`create-game/stages.ts`、`game-ops/{restore,graph}.ts`、`db/schema.ts` 去掉锚点 `description`。
- [ ] 渲染与投影：`stage-state/describe.ts`、`memory/{prompts,stage-opening}.ts`、`client-view/{types,project}.ts`、`routes/schemas/{client-view,graph}.ts` 去掉「描述」层。
- [ ] 前端：`apps/web/src/pages/game/panels/AnchorPanel.tsx`、`apps/admin/src/pages/game/graph/StagePanel.tsx` 去掉描述行；`pnpm gen:api` 重新生成 OpenAPI 与 client schema。
- [ ] 测试：更新 `test-world.ts`、`world-definition`、`stage-anchor-tools`、`snapshot-restore`、`game-plan`、`stage-view`、`stage-passage`、`stage.test`、`campaign-context`、`seed-world`、`pickup-anchor` 等；补一条旧快照含锚点 `description` 恢复时被忽略的用例。

## 种子与 mock 逐条处理

原则：纯氛围或与 `profile` / `environment` 重复的直接删；可见事实并入 `look`；机关、结构、历史等稳定事实归对应舞台 `profile`（必要时 `environment`）；不迁移到 `situation`。全部改动后内容版本递增（bell-monastery.v27、crow-grave.v14、broken-bridge-inn.v17），并同步 `.md` 说明与 web mock fixtures。

### bell-monastery

- [ ] `graveyard/lock`「铁链拴在门内的门闩上，链头从门缝里穿出来」→ `graveyard` profile 陈设。
- [ ] `graveyard/cellar-stairs`「第九级底下是空的，踩上去会响」→ `graveyard` profile 陈设。
- [ ] `graveyard/crematorium-door`「门板背面钉着一层薄铁皮」→ `crematorium` profile 陈设。
- [ ] `graveyard/pit-edge`「坑沿土被翻动，底下埋烂绳」→ 删除（纯伏笔，无机制引用）。
- [ ] `coffin/coffin-mouth`「钉子还挂在棺盖边上，钉尖是弯的」→ 并入 `look`。
- [ ] `cellar/altar`「凹槽底下刻着一圈细齿，方向与钟形纹相反」→ `cellar` profile 陈设。
- [ ] `cellar/cellar-stairs`「最下面一级台阶松了，底下塞着木楔」→ `cellar` profile 陈设。
- [ ] `bell-crypt/bell`「挂钟舌的铜耳被锯断，钟舌不在钟里」→ `bell-crypt` profile 陈设。
- [ ] `bell-crypt/crypt-gap`「湿泥是人手抹的，混着碎砖」→ `bell-crypt` profile 陈设。
- [ ] `crematorium/crematorium-door`「门内侧闩槽塞着烧硬的布条，门闩合不上」→ `crematorium` profile 陈设。
- [ ] `crematorium/fire-corner`「墙角地砖烧裂两块，底下垫着铁板」→ `crematorium` profile 陈设。
- [ ] `gate/lock`「干蜡是后来塞的，蜡里留着钥匙尖的印子」→ `gate` profile 陈设。
- [ ] `mountain-path/gate-back`「门背面钟形纹被刀刮过，划痕从正中劈下去」→ 并入 `look`。

### crow-grave

- [ ] `graveyard/tower-door`「锁孔周围木头比门板新，锁被换过」→ 并入 `look`（保留可见的新旧差异）。
- [ ] `graveyard/lock-stone`「整块青石运来，底下没有基座」→ `graveyard` profile 陈设。
- [ ] `graveyard/corpse-cart`「车辕被人锯断，断口埋在土里」→ `graveyard` profile 陈设。
- [ ] `graveyard/new-grave`「木牌背对着插，字刻在朝向土的那一面」→ `graveyard` profile 陈设。
- [ ] `watchtower/fire-basin`「火盆底下楼板砌着防火石板」→ `watchtower` profile 陈设。
- [ ] `watchtower/tower-door-inside`「门闩在外侧，里面只有顶木杠的槽」→ `watchtower` profile 陈设。
- [ ] `plague-cellar/small-coffin`「棺盖钉子是弯的，钉尖没进木头」→ 并入 `look`。
- [ ] `plague-cellar/cellar-names`「磨平名字下面还藏着一行更深的刻痕」→ `plague-cellar` profile 陈设。
- [ ] `plague-cellar/cellar-crack`「湿泥是从砖缝渗出来的，不是雨水泡的」→ `plague-cellar` profile 陈设。

### broken-bridge-inn

- [ ] `hearth-room/hearth`「烟道砌进后墙，没有能关的挡板」→ `hearth-room` profile 陈设。
- [ ] `hearth-room/counter`「柜台背面钉着加厚横木，底下钉死暗格」→ `hearth-room` profile 陈设。
- [ ] `hearth-room/door`「门闩在外侧，屋里只有顶门杠凹槽」→ `hearth-room` profile 陈设。
- [ ] `kitchen/stove`「铁锅砌死在灶里，提不下来」→ `kitchen` profile 陈设。
- [ ] `kitchen/water-vat`「缸底埋进土里半尺，搬不动」→ `kitchen` profile 陈设。
- [ ] `kitchen/kitchen-door`「皮帘后那道门没有门闩，只靠帘子挡烟」→ `kitchen` profile 陈设。
- [ ] `kitchen/kitchen-back-door`「门闩在外侧，屋里只能用麻袋顶住门脚」→ `kitchen` profile 陈设。
- [ ] `yard/yard-door`「门轴嵌在外侧，从院子里能卸下门板」→ `yard` profile 陈设。
- [ ] `yard/wood-shed`「棚架半边陷在泥里」→ 并入 `look`；「一动就晃」删除。
- [ ] `yard/ash-pile`「灰堆下土烧结成硬壳，铲不动」→ `yard` profile 陈设。

## 文档

- [ ] `docs/stage.md`：锚点只讲 `look` / `situation`；`update_anchor` 只改名字与现状。
- [ ] `docs/items.md`：删掉「文本与锚点同形」；道具 `description` 规则保留。
- [ ] `docs/seed-authoring.md`：锚点写法去掉 `description`。
- [ ] `docs/terminology.md`：`锚点样貌` / `锚点现状` 去掉与 `description` 的互斥说明。
- [ ] 同步三个 seed 的 `.md` 说明；按 `docs-writing` / `engine-terms` 跑检查脚本。

## 验证

`pnpm typecheck:fast`、`pnpm lint`、`pnpm lint:md`、server / web / admin 测试、`check-docs.mjs`、`check-terms.mjs`，以及 `agent:game` / `agent:api` e2e（锚点渲染只有外观与现状、`update_anchor` 不写描述、旧快照恢复忽略描述）。
