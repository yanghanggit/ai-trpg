# 词缀通用表达式

## 现状

- 静态词缀可读数值只有 `AffixStatRef` 的两个引用：`actor.damage`、`item.damage`；固定整数已支持（`DamageAmount = number | { ref; factor? }`）。
- 静态条件只有 `AffixCondition = "ambush"`；静态阶段读不到目标属性，目标格挡在结算收尾统一减一次。
- 文本占位符只认 `{{actor.damage}}`、`{{item.damage}}`、`{{item.name}}`，且只渲染静态词缀。
- agent 词缀拿提示词事实（发起者源属性、道具 stats、目标 block/hp/形态/外观/静态结果），数值由 `damageTarget` 直接给整数，不解析表达式。
- affix schema 是 strict，没有词缀局部参数或自定义属性；`actor.damage` 是结算快照现算值，`item.damage` 是道具终值。

## 根设计

1. **计算是计算**：静态计算是纯函数，输入冻结快照与内容规则，结果确定可复现；不调 LLM、不读写库、不做叙事判断；计算结果与落账分开。
2. **推理是推理**：推理输入由明确的注入器装配（世界事实、角色/道具事实、动作结果、静态结果、目标事实、工具范围）；输出仅是受校验的 agent tools 调用，工具只提交追加提议，数值边界由引擎统一处理。
3. **先算后推，单向依赖**：静态先计算并落账，结果成为不可变事实；推理只追加，不重算静态结果、不回滚静态后果；失败只等于没有追加。
4. **静态结果注入推理输入**：静态输出作为结构化事实补充进推理上下文，agent 读已计算结果，不反推或重算；泛化玩法靠事实注入而不是让模型猜状态。
5. **结果有明确的承受者、投递通道与观察者**：事实与观察分离，结果先产出事实，再按受众投影成观察；受影响者、发起者反馈、同舞台角色观察、舞台记忆与公共事件流各有明确收件人。裁决 agent 没有观察者视角，输入可含控制面事实，但角色可见文本的名字、受众与私有信息由引擎渲染和守卫；静态与推理追加共用同一套观察模板、受众、去重与守卫规则。

分层固定为：**值模型与表达式求值（静态）→ 结构化静态结果 → 推理输入注入 → 工具追加 → 事实与观察按受众投递**。`{{actor.damage}}` 这类文本占位符只负责静态结果的可读渲染并进入注入上下文，不是表达式语言，也不反向参与数值计算。

## 目标

把「词缀能读哪些值、怎么算、什么条件成立、如何校验与展示」收成一套受限、可复用的表达式，先服务词缀，避免为每个数值或条件加特例字段；同时把静态结果到推理输入的注入接口收清楚。

## 待定

- 范围：只扩展伤害 `amount`，还是同时覆盖条件与 agent 工具数值参数？先选最小可用面。
- 宿主：允许哪些引用——actor / item / target / anchor / affix 局部参数？各能读哪些字段（只 `damage` 还是整个 `Stats`）？
- 发起者取源属性还是终值；目标取快照哪些字段；目标格挡与既有结算减防如何不重复。
- 是否引入 affix 局部参数（如 `params.bonus`）及引用形式；不把 affix 变成新的 `Stats` 宿主。
- 条件事实边界：除 `ambush` 外是否开放生命/属性比较；形态、种族这类文本语义仍留给 agent。
- 运算符最小集：常量、引用、加减乘、`factor`、四舍五入；是否需要比较与逻辑组合。
- 语法与位置：结构化 JSON AST（zod discriminated union）还是字符串表达式；禁止 `eval` 与任意脚本；非法引用在建局校验失败。
- 展示与校验：静态 `content` 占位符与表达式结果如何渲染；agent 只读静态结果，不重算表达式。
- 观察投递：静态与推理追加结果的收件人矩阵、`stage` / `private` 受众、同一词缀同一目标去重，以及角色可见文本的名字与私有信息守卫。
- 无兼容层：开发期直接改内容并重灌，现有 dark-fantasy 词缀按新语法修改。

## 先行决定

1. 静态结果作为推理输入需要结构化输出哪些事实（每目标结果、减防前后值、死亡、观察文本等），以及注入器的边界。
2. 宿主引用清单与字段白名单。
3. 是否需要 affix 局部参数；与固定 `amount: number` 的边界。
4. 最小运算符、条件语义与舍入规则。
5. 静态结果与推理追加结果的投递通道、受众规则和观察去重边界。

## 涉及位置

- 类型与求值：`apps/server/src/game/kernel/affixes.ts`、`apps/server/src/game/settlement/settle.ts`
- 内容校验：`apps/server/src/game/world-definition/item-schema.ts`
- agent 输入与工具：`apps/server/src/game/agents/affixes/prompt.ts`、`run.ts`、`tools.ts`
- 结果投递：`apps/server/src/game/observations/templated.ts`、`apps/server/src/game/kernel/observation-template.ts`
- 文档与测试：`docs/affixes.md`、`docs/information-disclosure.md`、`docs/terminology.md`、`apps/server/test/world-definition.test.ts`、`settlement.test.ts`、`items-and-interactions.test.ts`
- 当前用到的种子：`apps/server/seeds/dark-fantasy/`（`actor.damage`、`item.damage`、`when: "ambush"`、agent 文本）
