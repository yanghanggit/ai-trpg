# 词缀数值引用与 attack / damage 用词

待定：`AffixStatRef` 的内容引用改成什么、`attack` 级内部命名清到哪一层。定了再动手。

## 现状

`kernel/affixes.ts`：

```text
AffixStatRef = "attack" | "item.damage"
  用于 DamageAmount（ops.amount 的 { ref, factor? }）
  也用于 content 占位符：{{attack}} / {{item.damage}}（另有 {{item.name}}，不属 AffixStatRef）
  settlement/settle.ts 的 statValue 解析：
    attack → ActorSnapshot.stats.damage（combatReadoutOf 按规则现算）
    item.damage → itemDamageOf(ItemSnapshot.stats, rules.itemDamage)，默认取 stats.damage
  world-definition/item-schema.ts 的 statRefValues 与 renderContent 校验重复维护白名单
```

`packages/engine/src/stats` 的正式概念只有：

- 源属性：`maxHp` / `strength` / `wisdom` / `agility`（角色写）
- 终值：`damage` / `block`（道具固有；角色不存，结算期现算）
- 中文名：`damage` = 伤害，`block` = 格挡

`Stats` 没有 `attack`。`attack` 只存在于规则与内部读数：规则槽 `attack-power`、`AttackMode`、`attackPower` / `unarmedAttackPower`、减防插件参数 `attack`、观察字段 `attacker` / `attackerActorId`、`prompt-hints.ts` 的 `attackKinds`，以及词缀内容契约的 `"attack"` / `{{attack}}`。

`strike` / `cleave` / `brawl` 是动作（`ActionKind`；中文挥击 / 横扫 / 肉搏），也是词缀触发名；`use` 只在声明伤害 op 时命中。

## 问题

- `AffixStatRef` 把角色快照的派生 `stats.damage` 暴露成不在 `Stats` 里的别名 `attack`，同时用 `item.damage` 路径引用道具的同一 `stats.damage` 字段：同一个字段，两套命名法，一个像属性，一个像宿主路径。
- 内容词表没有锚在 `Stats` 上：`AffixStatRef`、`statRefValues`、`renderContent`、文档与种子各自知道 `attack`；规则或属性改动时要人工同步。
- 「攻击」同时指动作（`strike` / `cleave`）、数值（`attack`）、出手方（`attacker`）。内容作者无法从词判断它指什么；`{{attack}}` 的数值含义由 `attack-power` 规则静默决定（armed 时含装备终值，unarmed 不计）。
- `damage` 本身也有分层：属性字段 `Stats.damage`、伤害 op（`op.kind: "damage"`）、生命效果（`HpEffect.kind: "damage"`）、结果数字（`intended` / `mitigated` / `actual` / `dealtDamage`）、中文叙述里的「伤害」。它至少有 `Stats` 字段作锚，但文档与用词未登记边界。
- `docs/terminology.md` 未登记 `damage` / 挥击 / 横扫，也没有排斥 `attack` 作为机制词；当前只有「伏击 = 一次攻击」的叙述用法。

## 可选方向

### 方案 A：引用使用宿主限定字段名（推荐方向之一）

- 内容引用改为 `actor.damage` 与 `item.damage`，占位符改 `{{actor.damage}}` / `{{item.damage}}`，删掉 `"attack"`。
- 语义：`actor.damage` = 出手者快照的 `stats.damage`（仍按 `attack-power` 现算）；`item.damage` = 承载词缀道具的固有 `stats.damage`。
- 对称、限定宿主，未来能自然扩展 `actor.strength` / `item.block`；代价是占位符变长，且 `actor.damage` 仍是结算期现算值。

### 方案 B：角色侧直接用字段名 `damage`

- 内容引用改为 `damage` 与 `item.damage`，占位符 `{{damage}}` / `{{item.damage}}`。
- 与 `STAT_LABELS.damage` 同词、最短；代价是省略了宿主，仍要靠上下文知道未加前缀的是出手者，且与 `damage` op / 结果数字同词，需靠类型与文档分层。

### 方案 C：保留 `attack` 并把它正式登记为独立概念

- 承认「攻击力」是独立读数值，不属于 `Stats` 字段；补类型/文档/单一来源。
- 与「聚焦 `Stats` 明确提出的概念」的本意相左，且继续与 `strike` / `cleave` 的「攻击动作」冲突，不优先。

## 连带要定的

- `strike` / `cleave`：保持动作名；内部 `attackKinds` 是否改为 `weaponActionKinds` / `slotActionKinds`；文档「两个攻击动作」改说「两个武器动作 / 挥击与横扫」。
- `attacker` / `attackerActorId`：是否统一为 `initiator` / 出手者，或作为观察角色名保留。
- `attack-power` 规则槽、插件 key、`AttackMode`：属持久化规则契约，是否只保留为内部规则名、不进内容词表；改名影响面更大，建议不动或单列。
- `docs/terminology.md`：登记「伤害」（`damage`）、「挥击」（`strike`）、「横扫」（`cleave`）的边界；「攻击」限定为叙事用法还是废弃机制词。
- 迁移：按仓库约定数据可重灌、不写兼容层；种子、测试、文档里的 `{{attack}}` / `{ ref: "attack" }` 全量替换。

## 涉及文件（方案 A/B 的预估）

- 类型与结算：`kernel/affixes.ts`、`settlement/settle.ts`、`settlement/types.ts`（`DamageAmount` / 快照）
- 内容校验：`world-definition/item-schema.ts`（`statRefValues`、`damageAmountSchema`、content 占位符校验）
- 种子：`seeds/dark-fantasy/crow-grave.ts`、`bell-monastery.ts`、`broken-bridge-inn.ts` 及测试自建世界
- 测试：`settlement.test.ts`、`seed-world.test.ts`、`crow-grave.test.ts`、`cleave.test.ts`、`items-and-interactions.test.ts`、`world-definition.test.ts`、`game-plan.test.ts`、`test-world.ts` 等
- 文档：`docs/affixes.md`、`docs/attributes.md`、`docs/items.md`、`docs/terminology.md`；按 `docs/README.md` 写作约束整体优化相关篇章
- 内部命名（若定）：`prompt-hints.ts` 的 `attackKinds`，以及 `observation-text/` 的 `attacker` 相关字段
- 术语检查：`docs/terminology.md` 的废弃词表与 `check-terms.mjs`

## 动手时

按选定方案改上述引用点与文档，种子重新导入（`pnpm db:reset --yes` 再 `pnpm db:seed`）；跑 `typecheck:fast`、`lint`、`test:unit`、`test:db`、`check-docs.mjs`、`check-terms.mjs`。
