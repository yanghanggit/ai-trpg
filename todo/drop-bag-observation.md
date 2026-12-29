# 掉落背包进入 actor 观察上下文

分支：`feat/drop-bag-observation`

## 现状

- 尸体掉落背包由 `ActorState.dropBagItems` 装配，已经随状态读模型进入每次 actor 规划；但 actor 提示词的「同舞台角色」只渲染穿戴摘要，不渲染 `dropBagItems`。
- 目前只有 `inspect` 的动作反馈会读掉落背包：活人只列原背包，尸体额外列出「掉落背包」；`look_stage` 也只列角色与锚点道具，不列掉落背包。
- 锚点道具的披露口径是：每次 actor 规划时由「当前环境」和 `look_stage` 共同展开（`describeStageAnchors`），不占行动、不写观察或记忆。

## 口径

- 尸体掉落背包是同舞台可见的现场事实，与锚点上的道具同一条披露流程：在 actor 回合规划的「当前环境」中直接展开，并在 `look_stage` 同步可见；不占行动、不需要 `inspect`，不写观察与记忆，每回合读当前状态。
- 只披露掉落背包（死亡时转入的非装备类道具与掉落材料）；角色原背包（活人的全部携带物、尸体留下的装备等）仍不进免费上下文，只能由 `inspect` 查看并留痕。
- 披露范围跟随「同舞台且可感知」：隐匿者不在名单里，其掉落背包也不展开；只在当前舞台，不跨舞台。
- 条目与锚点道具同粒度：名字、道具序号、大类、来源（材料）、外观、描述；模型可直接按道具序号点名 `loot`。
- `inspect` 只列目标原背包（活人与尸体相同），不再重复列掉落背包；动作本身仍占一次行动、仍惊动目标与在场者，公开事件与留痕规则不变。

## 代码

- [ ] `apps/server/src/game/agents/actor-turn/prompt.ts`：`renderActorList` 在可见的尸体行下展开其 `dropBagItems`（空时与锚点无道具一样省略，不写「掉落背包：无」）；活人只保留穿戴摘要。
- [ ] `apps/server/src/game/agents/actor-turn/tools.ts`：`describeStageForActor`（`look_stage`）复用同一份尸体掉落背包渲染；把两处角色行/道具行收敛到单一渲染函数，避免提示词与查看工具漂移。
- [ ] `apps/server/src/game/item-state/describe.ts`：按需补一个供当前环境与 `look_stage` 共用的道具行渲染（复用 `describeDropBagItems` 的字段与格式），不改现有 `describeItemText` 的公共标签规则。
- [ ] `apps/server/src/game/actions/inspect.ts`：工具描述去掉「尸体同时显示掉落背包」；`applyInspect` 不再读取或拼装掉落背包，只返回原背包清单（含已穿戴标记）。
- [ ] `apps/server/src/game/actions/index.ts`：`ACTION_SUMMARIES.inspect` 同步为「查看同舞台目标原背包里的全部道具，目标与在场者会察觉」，与工具描述一致。
- [ ] `apps/server/src/game/agents/actor-turn/prompt-hints.ts`：更新 `inspectHint`——搜刮不必先 `inspect`，掉落背包与道具序号已在当前环境；查看仍用于看清对方原背包或偷窃前确认道具，仍占行动并惊动目标。
- [ ] 确认不改：`actor-plan/*`、`game/actions/loot.ts` 的落账规则、`game-state.ts` 与持久化（掉落背包已随状态读入）、`memory/state-note.ts` 的「当时」附注、契约与前端（控制面已展示掉落背包）。

## 测试

- [ ] `apps/server/test/items-and-interactions.test.ts`：改写尸体 `inspect` 用例与死亡转移用例——查看只列原背包，不再出现「掉落背包：无 / 灰烬符牌」；补断言：actor 回合输入（当前环境）与 `look_stage` 展开尸体掉落背包（含道具序号、名称、外观、材料来源与描述），不展开活人原背包和尸体原背包装备。
- [ ] `apps/server/test/actor-turn-prompt.test.ts`：同步 `inspect` 提示断言，并补「掉落背包在场可见、搜刮无需先查看」的取舍。
- [ ] `apps/server/test/game-slice.test.ts`：`ACTION_SUMMARIES` 或工具描述文案变化时，同步 `corpseService.input` / `keeperService.input` 的断言。
- [ ] `apps/server/test/drop.test.ts` / `apps/server/test/corpse-tasks.test.ts`：材料写进掉落背包后，下一回合 actor 输入可见；若有旧查看断言按新口径更新。
- [ ] `apps/server/test/concealment.test.ts` 或 `items-and-interactions.test.ts`：补隐匿角色/尸体不展开掉落背包的边界。
- [ ] `apps/server/test/prompt-audit.test.ts` 与 `audit:prompts`：新增投影文本所在模块已登记（投影模块或任务提示词来源），无未登记文本。

## 文档

- [ ] `docs/items.md`：「可见性」把尸体掉落背包并入同舞台可见通道，原背包仍只由 `inspect` 查看；「转移与搜刮」把 `inspect` 查看尸体同时列两个背包改为只列原背包；「掉落」把「要知道尸体上有什么得看（`loot` / `inspect`）」改为掉落物随尸体进入下一回合观察输入，搜刮走 `loot`，不写观察与记忆。
- [ ] `docs/information-disclosure.md`：actor 全知边界补「同舞台尸体的掉落背包与锚点上的道具一样在回合观察输入中展开」，原背包仍需 `inspect` 并留痕。
- [ ] `docs/actor-actions-memory.md`：「信息不对称」把「他人的背包清单不是免费读取」限定为原背包，说明尸体掉落背包属于现场可见。
- [ ] `docs/terminology.md`：核对「掉落背包」条目，必要时只补一句可见性关系，不复述规则。
- [ ] `apps/server/seeds/dark-fantasy/crow-grave.md`：测试矩阵「钥匙与妙手」去掉「名字靠 `inspect` 看清」，改为掉落背包随当前环境可见、原背包仍靠 `inspect`；核对 `bell-monastery.md` 无旧口径。
- [ ] 全仓搜索「掉落背包」「`inspect`」「尸体同时显示」等旧措辞，清理代码注释、seed 说明与测试标题中会被新口径推翻的说法。
- [ ] 按 `docs-writing` / `engine-terms` 跑 `check-docs.mjs` 与 `check-terms.mjs`。

## 待确认

1. `inspect` 是否彻底不再展示掉落背包（推荐：是，只列原背包，避免与当前环境重复；掉落的公开事件与留痕不变）。
2. 尸体掉落背包为空时是否省略整段（推荐：省略，与锚点无道具时一致）。
3. 呈现位置：挂在「同舞台角色」对应尸体行下，还是单列「## 尸体掉落背包」小节（推荐：挂在尸体行下，参照锚点道具挂在锚点下）。
4. 是否同步把掉落背包道具名写进行动事实后的「当时」附注（`memory/state-note.ts`）：当前计划只改回合规划的观察输入，暂不改。

## 验证

`pnpm typecheck:fast`、`pnpm lint`、`pnpm lint:md`、`pnpm -C apps/server test:run`、`pnpm audit:prompts`、`node .pi/skills/docs-writing/scripts/check-docs.mjs`、`node .pi/skills/engine-terms/scripts/check-terms.mjs`；必要时用 `agent:game` 走一具尸体，确认下一回合输入列出掉落背包且 `loot` 能按序号点名。
