# 词缀静态效果插件

只解决静态词缀的计算与条件插件化。静态结果注入、观察模板与受众、agent 输入和工具不随本待办改动。

## 现状

- 静态词缀 op 仍是声明式：`damage` 用 `damageAmount`（常量或 `{ ref; factor? }`），条件只有 `when: "ambush"`；`settlement/settle.ts` 逐项分支解释。
- `observe` 已是结构化模板与受众，渲染、守卫、投递与去重由引擎负责；agent 词缀仍由推理端决定追加。
- engine 已有可复用插件契约：`PluginRef` 存 `{ plugin, version, params }`，`createRuleEngine` 负责注册、zod 参数校验、版本与默认引用；词缀尚未接入。

## 已定设计

- 内容是数据，行为是代码插件：世界内容只引用已注册插件的 key、版本与参数，不携带函数、闭包或可执行字符串。
- 插件是纯函数与具名口径：冻结上下文加参数产出结果；不读库、不调模型、不取时钟或随机数；不嵌套表达式树或拼通用条件语言。
- 效果 op 形如 `{ kind: "effect", plugin, version, params }`，与 `{ kind: "observe", template, visibility? }` 组成判别联合；一个 op 在每对「词缀、目标」上求值一次，多条 op 由引擎组合（伤害求和）。
- 上下文冻结为：

```ts
type AffixActorFacts = Readonly<{
  stats: Stats;
  hp: number;
  concealed: boolean;
  deathDeclared: boolean;
}>;

type AffixEffectContext = Readonly<{
  trigger: AffixTriggerKind;
  initiator: AffixActorFacts;
  affected?: AffixActorFacts;
  item: Readonly<{ stats: Stats }>;
  affix: Readonly<{ stats: Stats }>;
  rules: GameplayRules;
  ambush: boolean;
}>;
```

- 插件实现按插件体系放 engine，因此上下文只由 engine 可表达的纯数据组成；server 从冻结快照与本局规则组装传入。
- `initiator` / `affected` 读结算期终值（`damage` / `block` / `maxHp`）与 `hp` / `concealed` / `deathDeclared`，不另给源属性；非角色目标没有 `affected`，插件返回伤害结果时必须存在 `affected`。
- 条件可比较快照里的生命与终值；形态、种族这类文本语义仍留给 agent。
- `item` / `affix` 只暴露归一化后的 `Stats`，不暴露名字、文本或其他词缀；名称与文本留给渲染层。
- `rules` 是本局冻结的规则开关；`ambush` 是动作事实。新事实只能加进上下文字段并改插件签名，不设通用事实袋或可引用字段清单。
- 初版插件清单与参数已定：

| 插件 | 参数 | 行为 |
| --- | --- | --- |
| `affix-flat-damage` | `{ damageAmount }` | 恒生效的固定伤害 |
| `affix-actor-damage` | `{ factor? }` | 读出手者快照 `Stats.damage` |
| `affix-item-damage` | `{ factor? }` | 读道具终值（经本局 `item-damage` 规则） |
| `affix-local-damage` | `{ factor? }` | 读词缀局部 `Stats.damage` |
| `affix-ambush-item-damage` | `{ factor? }` | 仅伏击时追加道具终值 |

- 缩放沿用 `Math.round`，`factor` 默认 1；各插件用 strict zod schema 校验参数，禁止嵌套表达式、条件对象或脚本字符串。
- 插件表按现有插件体系放在 engine（与玩法规则插件同层），server 只组装上下文并调用；复用 `createRuleEngine` / `definePlugin` 的引用、校验与版本语义。
- 内容 schema 只校验 op 结构；插件 key/version/params 在建局物化时与 `gameplayRules` 一起由插件注册表校验，非法即建局失败。
- 插件只返回：

```ts
type AffixEffectResult =
  | { status: "inactive" }
  | { status: "active"; damageAmount: number };
```

`inactive` 不点亮词缀、不产生伤害；`active` 即使 `damageAmount` 为 0 也算声明了伤害 op。插件不碰观察、受众、静态结果注入或 prompt。

## 待做

- 在 engine 建词缀插件表与上表五个插件，各自 strict 参数 schema、版本固定。
- `AffixOp` 改为效果插件引用 + 观察 op；内容 schema 校验结构，建局物化时校验插件引用与参数，错误提示指出 affix/trigger/op 位置。
- `settle` 改为按插件表求值，移除 `damageAmount` / `when` 直接分支；静态结果继续产出既有 `AffixStaticEntry` / `AffixStaticResult`。
- 迁移 dark-fantasy 种子与测试到插件引用；更新 `docs/affixes.md`、`docs/rules.md` 与种子验收文档；无兼容层。

## 涉及位置

- 插件实现与注册表：`packages/engine/src/plugins/types.ts`、`packages/engine/src/plugins/registry.ts`、新建 engine 词缀插件表与初版插件
- 类型与结算：`apps/server/src/game/kernel/affixes.ts`、`apps/server/src/game/settlement/settle.ts`
- 内容校验与建局：`apps/server/src/game/world-definition/item-schema.ts`、`apps/server/src/game/create-game/world.ts`
- 文档、种子与测试：`docs/affixes.md`、`docs/rules.md`、`apps/server/seeds/dark-fantasy/crow-grave.md`、`apps/server/seeds/dark-fantasy/*`、`apps/server/test/settlement.test.ts`、`world-definition.test.ts`、`seed-world.test.ts`、`cleave.test.ts`、`crow-grave.test.ts`、`items-and-interactions.test.ts`、`test-world.ts`
