# 尸体掉落重写

分支：`feat/rewrite-corpse-drop`。以下为审阅收集的现状与待确认问题，确认后再动代码。

## 现状（已核对）

- 推理在 `apps/server/src/game/agents/drop/{input,run,tool}.ts`；编排是 `game-ops/corpse-settle.ts` 收尾第三段；落库是 `game/persistence/items.ts:writeDroppedItems`。
- `drop` 是 `EventActionKind`（`kernel/actor-action.ts:232`），只作能力声明，不进回合计划与工具表，不属于 `ACTION_KINDS`；死亡收尾按 `actor.actions.includes("drop")` 检查，未声明直接跳过、不算失败。
- 旁路借死者 memory 走 `renderWithMemory`，`mutateMessages: false`，不写记忆、不追发观察或事件；任务输入只含 `signature.form` 与 `conditions.text`（`buildDropInput`），测试 `world-premise-context.test.ts:72` 断言不含 `worldPremise` 与 `stage.environment`。
- 单终止工具 `drop_materials`：最多 2 条、每条 `count` 1–10、key 小写 slug；`parseDrops` 做 key/name/look/description 校验与 `assertWorldFaceText` 角色名拦截（全量角色名来自 `bypass/target.ts`）。
- 写材料 + `markCorpseTaskDropped` + `bumpGameVersion` 同事务；已有 `dropped_at` 跳过；并发抢占失败返回 `null`、不报错不写。
- 道具定义冲突：新 key/名字不得占用另一个已有定义；同 key 必同名、同名必同 key；可堆叠同类材料并入已有行，否则各自成行。整批拒绝靠外层事务回滚。
- 失败只记 `dropFailure`、按无材料收尾；作业 `maxAttempts: 1`、任务置 finished，`dropped_at` 为空也不会补跑。
- seeds 声明点：`woodland-hunting-ground.ts:112`（野猪）、`bell-monastery.ts:438/462/575`（犬、小鼠“坏运气”、鼠王）；其余角色（含 `crow-grave` 全部）未声明。校验在 `world-definition/schema.ts`（`z.enum(DECLARED_ACTION_KINDS)`）。
- 文案与验收：`bell-monastery.md:38`、`crow-grave.md:55`、`woodland-hunting-ground.md`；规格在 `docs/items.md:55-57`、`docs/action-classes.md:14`、`docs/terminology.md:71/95`、`docs/seed-authoring.md:50`、`docs/agents.md:33`。
- prompt-audit 登记点：`prompt-audit/prompt-sites.ts:111-118`（`drop/input.ts`、`drop/tool.ts`、`drop/run.ts`）。
- 相关测试：`drop.test.ts`、`world-premise-context.test.ts:72`、`woodland-hunting-ground-loot.test.ts`、`tool-naming.test.ts`、`prompt-sites.test.ts`、`available-actions.test.ts`。

## 待确认的问题

- **重复条目语义**：`input.ts` 写“不同材料不能同 key 或同名”，但 `parseDrops` 允许完全相同的 key+name 重复提交（`drop.test.ts:100` 断言返回 2 条），随后 `writeDroppedItems` 合并，单条 `count ≤ 10` 可被绕过。批内去重还是允许重复累加二选一。
- **冲突报错与合并规则**：同名不同 key 报“材料名重复”，同名同 key 却放行，文案不清；同 key 同名但内容属性不同时是并入、拒收还是各自成行（`docs/items.md:55` 写“各自成行”），需定准。
- **`drop` 是否改名**：与 `apps/web/src/pages/game/stage/dropIntent.ts` 的拖拽“drop”同名易混；若改为 `corpse_drop` 等，需同步 `actions/catalog.ts`、`kernel/actor-action.ts`、`world-definition/schema.ts`、seeds 声明与 md、上述 docs 与测试。
- **条件失败时是否还掉落**：`condition` 段失败时 `buildDropInput` 退化为“无记录”但掉落照跑；决定跳过还是把 `cause`/失败信息补进输入。
- **`writeDroppedItems` 原子性**：整批回滚只靠调用方事务，函数本身被导出且测试直接调用；决定是否内置原子化或只收已解冲突的 draft。
- **隐私防线**：材料名/外观/描述是公共标签而推理能读死者私人记忆，目前只靠 `input.ts` 提示词约束；是否加轻量机制检查（真名、世界独有知识）需定。
- **失败是否补跑**：现状失败即收尾结束、不补账；若重写要补跑，需放宽任务终态或加独立补偿入口。
- **`drop` 声明方式**：是否保留“逐角色显式声明”，还是改为默认所有死者产材料、或按 kind 区分。

## 动手时要带的清单

- 同步更新 `prompt-audit/prompt-sites.ts` 登记与相关测试。
- 同步 seeds 声明、seeds 三份 md 验收表与 `docs/` 各条目。
- 确认 `material` 仍是框架唯一主动创造的道具，入口仍只有死亡掉落，取走仍只走 `loot`。
