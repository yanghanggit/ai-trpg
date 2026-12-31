# 狩猎奇幻内容包与 loot 测试剧本

已确认环境基线：前近代东西方高度融合、时令与行路、低魔、巨兽属生态；不写具体冲突与剧情。

## 内容包与 agents

- [ ] 建 `apps/server/seeds/hunting-fantasy/campaign.ts`：写 `HUNTING_FANTASY_SETTING`
- [ ] 建 `apps/server/seeds/hunting-fantasy/agents/`：`spec.ts`、`index.ts`、`affixes.ts`、`story.ts`、`compact.ts`、`dialogue-audit.ts`，口径改成本世界的宿场、山路、时令、匠户、猎户与兽迹，拒现代词与越界题材
- [ ] 建 `apps/server/seeds/hunting-fantasy/index.ts`：用 `assembleWorld` 导出 `LOOT_TEST_WORLD`

## 测试剧本 `loot-test`

目标：1 stage + 2 actor；玩家猎人打死怪物后，用 `loot` 搜走尸体掉落物。

- [ ] `loot-test.ts`：`key: "loot-test"`，`contentVersion: "loot-test.v1"`，`functionPrompts` 由新 agents 与 `HUNTING_FANTASY_SETTING` 装配
- [ ] 唯一 stage：只声明 `submit_environment`；`environment` 不含角色名与未通舞台名；无 passages、无 zones
- [ ] 猎人 actor：`isDefaultPlayerActor: true`；自带武器（`strike` + 伤害词缀）与护甲；`actions` 含 `loot`；数值保证能稳定击杀怪物
- [ ] 怪物 actor：非人巨兽；低血量低格挡；`actions` 含 `brawl`、`drop` 等；材料由死亡掉落生成，尸体可被 `loot`
- [ ] 不写跨角色真名；若 `profile` / `openingBriefing` 必须写到对方，补对应 `signatureNames`
- [ ] 世界 `actions: ["notify_stage"]`

## 配套内容

- [ ] `loot-test.knowledge.ts`：最小世界知识（猎场、巨兽、武器或猎户）
- [ ] `loot-test.eval.ts`：与知识一一对应的正例，加不存在的负例
- [ ] `loot-test.speech.ts`：两 actor 口语例句；怪物只写设定允许的声音与动作
- [ ] `loot-test.md`：写意图、验收与删除条件

## 注册与验证

- [ ] `apps/server/seeds/index.ts` 注册 `"hunting-fantasy:loot-test"`
- [ ] `apps/server/seeds/eval.ts` 注册 `"hunting-fantasy:loot-test"`
- [ ] 跑 `content-pack-contract`、`typecheck`、`lint:md`；补或跑建局后击杀并 `loot` 的测试，必要时用 agent-game 实测
- [ ] 跑 `check:names` 与 prompt 泛化测试，确认新内容包未污染框架层

## 暂不做

- 不改引擎、不加新动作或新插件
- 不扩多舞台、多角色、剧情与知识分层
- 不用现实专名与《怪物猎人》专名
