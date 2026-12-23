# LLM 输出多语言健壮性

| 阶段 | 做什么 | 触发 |
| --- | --- | --- |
| B | 世界面守卫：名字泄漏与脱敏不用裸子串，按语言边界／归一化匹配；英语短名不能再误伤普通词 | 英语内容进入前 |
| C | 词缀见证模板：占位符改成结构化字段或分段模板，不再解析自由文本里的花括号 | 词缀 agent 换语言前 |
| D | 非 actor 目标的稳定引用：道具、锚点、舞台名按需迁 ID；词缀内部 target 名等也归这里评估 | 与多语言内容一起评估 |
| E | 口语例句标签：逗号分隔改数组；跨语言标签不再靠精确字符串交集命中 | 有英文内容包时 |
| F | 多语言回归用例：英文短名子串、全角标点／花括号、翻译后的标签 | 每阶段落地时 |

现状命中点：

- 名字泄漏与脱敏：[guard.ts](../apps/server/src/game/kernel/addressing/guard.ts)、[match.ts](../apps/server/src/game/name-audit/match.ts)、[audit.ts](../apps/server/src/game/agents/compact/audit.ts)
- 词缀见证模板与 agent 内部目标名：[item-schema.ts](../apps/server/src/game/world-definition/item-schema.ts)、[witness.ts](../apps/server/src/game/settlement/witness.ts)、[run.ts](../apps/server/src/game/agents/affixes/run.ts)
- 其他显示名精确匹配：[lookup/index.ts](../apps/server/src/game/lookup/index.ts)、`fit.ts`、`use.ts`、`stage-turn/arbitrate.ts`
- 例句标签：[speech-examples.ts](../apps/server/src/game/memory/speech-examples.ts)

待定：

- 支持语言范围（中文／英文，是否日文等）→ 决定阶段 B 的分词与全半角归一化策略。
- 未命名/重名展示文案的具体写法与是否需要按语言本地化。
