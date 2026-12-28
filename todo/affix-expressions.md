# 词缀通用表达式

## 现状

- 静态词缀可读数值只有 `AffixStatRef` 的两个引用：`actor.damage`、`item.damage`；固定整数已支持（`DamageAmount = number | { ref; factor? }`）。
- 静态条件只有 `AffixCondition = "ambush"`；静态阶段读不到目标属性，目标格挡在结算收尾统一减一次。
- 文本占位符只认 `{{actor.damage}}`、`{{item.damage}}`、`{{item.name}}`，且只渲染静态词缀。
- agent 词缀拿提示词事实（发起者源属性、道具 stats、目标 block/hp/形态/外观/静态结果），数值由 `damageTarget` 直接给整数，不解析表达式。
- affix schema 是 strict，没有词缀局部参数或自定义属性；`actor.damage` 是结算快照现算值，`item.damage` 是道具终值。

## 目标

把「词缀能读哪些值、怎么算、什么条件成立、如何校验与展示」收成一套受限、可复用的表达式，先服务词缀，避免为每个数值或条件加特例字段。

## 待定

- 范围：只扩展伤害 `amount`，还是同时覆盖条件、观察可见性、agent 工具参数？先选最小可用面。
- 宿主：允许哪些引用——actor / item / target / anchor / affix 局部参数？各能读哪些字段（只 `damage` 还是整个 `Stats`）？
- 发起者取源属性还是终值；目标取快照哪些字段；目标格挡与既有结算减防如何不重复。
- 是否引入 affix 局部参数（如 `params.bonus`）及引用形式；不把 affix 变成新的 `Stats` 宿主。
- 条件事实边界：除 `ambush` 外是否开放生命/属性比较；形态、种族这类文本语义仍留给 agent。
- 运算符最小集：常量、引用、加减乘、`factor`、四舍五入；是否需要比较与逻辑组合。
- 语法与位置：结构化 JSON AST（zod discriminated union）还是字符串表达式；禁止 `eval` 与任意脚本；非法引用在建局校验失败。
- 属性归属：纯 `Stats` 运算是否下沉 `@ai-trpg/engine`；快照、触发条件与展示留在 server。
- 展示与校验：静态 `content` 占位符与表达式结果如何渲染；agent 只读静态结果，不重算表达式。
- 无兼容层：开发期直接改内容并重灌，现有 dark-fantasy 词缀按新语法修改。

## 先行决定

1. 表达式只用于静态计算，还是 agent 也用同一套表达式？
2. 宿主引用清单与字段白名单。
3. 是否要 affix 局部参数；与固定 `amount: number` 的边界。
4. 最小运算符、条件语义与舍入规则。
5. 归属包与落点文件。

## 涉及位置

- 类型与求值：`apps/server/src/game/kernel/affixes.ts`、`apps/server/src/game/settlement/settle.ts`
- 内容校验：`apps/server/src/game/world-definition/item-schema.ts`
- agent 输入与工具：`apps/server/src/game/agents/affixes/prompt.ts`、`run.ts`、`tools.ts`
- 文档与测试：`docs/affixes.md`、`docs/attributes.md`、`docs/terminology.md`、`apps/server/test/world-definition.test.ts`、`settlement.test.ts`、`items-and-interactions.test.ts`
- 当前用到的种子：`apps/server/seeds/dark-fantasy/`（`actor.damage`、`item.damage`、`when: "ambush"`、agent 文本）
