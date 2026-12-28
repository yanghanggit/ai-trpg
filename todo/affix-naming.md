# 词缀与触发命名梳理

待定：改到哪个方向、新名字叫什么。定了再动手。

## 现状

```text
内容定义 Affix{ key,name,content,mode?,ops? }
  挂在道具上：item.affixes[触发动作] = Affix[]（类型今天叫 AffixTriggers）
  内容校验  world-definition/item-schema.ts，触发规则读 AFFIX_TRIGGER_RULES
  物化归一  persistence/item-values.ts：空列表=未声明，mode 缺省=static
  授权      strike/cleave 看槽位 + actions + 有声明的词缀；use 只要身上有；fit 看固有动作 + 道具词缀
  静态结算  settlement/settle.ts：ops 求和 / 收 witness → 减防与截断一次
  落账      settlement/apply.ts；见证 settlement/witness.ts
  推理追加  agents/affixes/run.ts：agent 词缀，只追加、可失败
```

四个触发的来源不同：`strike` / `cleave` 是槽位携带，`use` 是持有携带，`fit` 是固有动作。触发集合 = `SlotActionKind | HeldActionKind | "fit"`。

## 设计意图

- 道具是宿主，动作是触发者，后果全在词缀：没有独立于词缀的默认后果层；`use` / `fit` 的基础事件只是引擎写的留痕。
- 一次动作最多引用一件道具，结算只读那一件 `ItemSnapshot`。
- static 与 agent 同构：共享见证结构与同一条减防收尾；agent 只追加，失败不影响静态。
- 触发单源：类型、内容校验、归一化、派发都从 `AFFIX_TRIGGERS` 与 `AFFIX_TRIGGER_RULES` 派生。
- 词缀是跨世界共享定义：`key` 与名字进世界身份共享空间，与状态效果同待遇。

## 命名诊断

- 字段 `affixes`（词缀）、类型 `AffixTriggers`（触发）、值 `readonly Affix[]`（词缀列表）三个维度错位；读起来像「道具拥有若干 trigger」。
- 打破后缀约定：其余是类型 `XxxKind`、常量 `XXX_KINDS`（`ActionKind` / `ACTION_KINDS`、`AffixTargetKind`）；只有这里写 `AffixTrigger` / `AFFIX_TRIGGERS`。
- 触发集合与上述三类动作的等价关系没进类型，只靠规则表与注释。
- `hasAffixes(item, trigger)` 读起来像「这件道具有没有词缀」；`affixesFor` / `agentAffixes` / `staticAffixes` / `itemsWithTrigger` 都默认那张表，名字不出维度。
- `HitAction = AffixTrigger | "brawl"` 名不副实：`fit` 永不命中；实际用途是结算与伤害文案的动作标签。
- `AffixOp`（内容静态 op）与 `AffixOperation`（推理端提交）名字近似、来源不同；见证形状在 `AffixOp` / `SettlementWitness` / `AffixOperation` 三处各写一遍。

## 方案

### 方向 1：只统一名（推荐先做）

- `AffixTrigger` → `AffixTriggerKind`，`AFFIX_TRIGGERS` → `AFFIX_TRIGGER_KINDS`。
- `AffixTriggers` → `AffixesByTriggerKind`（对齐 `MessagePayloadByKind`；备选 `AffixesByTrigger`、`ItemAffixTable`）。
- 补编译期关系：`AFFIX_TRIGGER_KINDS` 受 `readonly (SlotActionKind | HeldActionKind | "fit")[]` 约束。
- `hasAffixes` → `hasAffixesFor`（或整套 `affixesFor` / `agentAffixes` / `staticAffixes` / `itemsWithTrigger` 统一带维度后缀，待定）。
- 字段名 `affixes` 不改：它同时是内容字段与 `item_variants.affixes` 列名。

### 方向 2：在方向 1 上再清扫两处

- `HitAction` 改名并收紧为真正会命中的动作：`Extract<ActionKind, "strike" | "cleave" | "use" | "brawl">`；结算与见证分派仍按 `AffixTriggerKind`。
- 抽出共享的见证 op 形状供三处复用；`AffixOperation` 改名以区别于 `AffixOp`。

### 方向 3：英文词 trigger 一并换掉（不推荐）

改叫 `AffixActionKind` / `AffixesByActionKind` 等。中文「触发」在 `docs/affixes.md` 已是稳定术语，英文换词要维护两层映射。

## 影响面（方向 1 的改名范围）

`kernel/affixes.ts` 定名，以下文件引用需跟着改（共 29 个文件）：

- `kernel/`：`item-state.ts`、`observation-text/damage.ts`、`observation-text/types.ts`
- `settlement/`：`types.ts`、`action.ts`、`apply.ts`、`settle.ts`、`witness.ts`
- `actions/`：`strike.ts`、`cleave.ts`、`use.ts`、`fit.ts`、`registry.ts`
- `agents/`：`actor-turn/context.ts`、`affixes/prompt.ts`、`affixes/run.ts`、`affixes/types.ts`
- 内容与物化：`world-definition/item-schema.ts`、`world-definition/types.ts`、`persistence/item-values.ts`、`item-state/slots.ts`、`entity-identity/content.ts`、`entity-identity/game.ts`、`db/schema.ts`、`game-ops/restore.ts`
- 其它：`lookup.ts`
- 测试：`test/action-sources.test.ts`、`test/game-plan.test.ts`

文档不用改词：`docs/affixes.md` 只用中文「词缀 / 触发」，未出现 TS 标识符。

## 待定

- 做到方向 1 还是 1+2。
- 表类型叫 `AffixesByTriggerKind`（备选 `AffixesByTrigger`、`ItemAffixTable`）。
- helper 只改 `hasAffixes`，还是整套带维度后缀。

## 动手时要做的

- 按选定方向改 `kernel/affixes.ts` 与上述引用点，不动形状与行为。
- `pnpm typecheck:fast`、`pnpm lint`、`pnpm --filter @ai-trpg/server test:unit` 全绿。
