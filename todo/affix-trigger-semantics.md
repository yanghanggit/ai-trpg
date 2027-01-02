# 词缀触发的动作语义（AFFIX_TRIGGER_RULES）

`kernel/affixes.ts` 的 `AFFIX_TRIGGER_RULES` 是一张动作语义表，目前被两处消费：内容校验（哪些触发指得到角色）与结算命中（无伤害 op 时是否算命中）。它的形态有重复与失真的地方，值得收敛。

## 问题

- `targets` 的三元素列表只有 `includes("actor")` 被读过；`stage` 与 `scenery` 是宣称性的，运行时目标授权来自工具 schema 与 `resolve*`。改表不会被运行时遵守。
- 同一份动作语义散在三处：`AFFIX_TRIGGER_RULES`、工具/解析器的目标形状、`resolveUse` 的 `hasDamageOp` 检查（「带伤害的词缀不能指舞台/布景」没在表里表达）。
- 内容校验（`item-schema.ts`）与结算（`settle.ts`）依赖表上的两个谓词，但表放在 `kernel/affixes.ts`，与动作定义/工具分开。

## 要改什么

- 把触发形状归到动作定义层（`actions`）：新增触发仍由 `satisfies Record<AffixTriggerKind, ...>` 逼出两条回答——能否指角色、无伤害时是否算命中。
- 只保留真正被消费的谓词；`targets` 里没人读的 `stage` / `scenery` 要么删掉，要么由运行时授权真的读它。
- `resolveUse` 的伤害目标限制与表同源：要么表能表达，要么抽成共用判定函数，不再各写一遍。
- 内容校验、结算命中与规则判定读同一来源，补测试断言表与运行结果一致。

## 注意

- 这不是道具/内容数据：不得因为 `get_self` / `get_self_detail` 要披露而把目标域写进详情；详情只写单件对象事实。
- 迁移是改语义归属，不改现有内容行为；现有内容（`fit` 不可声明伤害、`use` 伤害只指角色、`strike/cleave` 恒命中）结果应保持不变。

## 验收

- 全仓只有一处声明「触发能否指角色 / 是否恒命中」，内容校验、结算、`resolveUse` 均从它读取。
- 无装饰性字段：表里每个字段都有实际消费者或运行时强制。
- 新增一个触发时漏写语义会编译失败。
- `pnpm typecheck:fast`、`pnpm lint`、相关 server 测试全绿。
