# LLM 输出多语言健壮性

| 阶段 | 做什么 | 触发 |
| --- | --- | --- |
| B | 世界面守卫：名字泄漏与脱敏不用裸子串，按语言边界／归一化匹配；英语短名不能再误伤普通词 | 英语内容进入前 |
| D | 非 actor 目标的稳定引用：道具、锚点、舞台名按需迁 ID；词缀内部 target 名等也归这里评估 | 与多语言内容一起评估 |
| E | 口语例句标签：逗号分隔改数组；跨语言标签不再靠精确字符串交集命中 | 有英文内容包时 |
| F | 多语言回归用例：英文短名子串、全角标点／花括号、翻译后的标签 | 每阶段落地时 |

现状命中点：

- 名字泄漏与脱敏：[guard.ts](../apps/server/src/game/kernel/addressing/guard.ts)、[match.ts](../apps/server/src/game/name-audit/match.ts)、[audit.ts](../apps/server/src/game/agents/compact/audit.ts)
- 词缀内部目标名：[run.ts](../apps/server/src/game/agents/affixes/run.ts)、[tools.ts](../apps/server/src/game/agents/affixes/tools.ts)
- 其他显示名精确匹配：[lookup/index.ts](../apps/server/src/game/lookup/index.ts)、`fit.ts`、`use.ts`、`stage-turn/arbitrate.ts`
- 例句标签：[speech-examples.ts](../apps/server/src/game/memory/speech-examples.ts)

评估：

- **E 可先拆半清**：例句 metadata 从逗号串改数组只动 rag 存储、对账与例句读取，独立且无兼容期；跨语言标签匹配要先定策略——放弃标签精确交集排序（标签只做展示与记录，按动作与轮转选句）可整项清掉，否则留作单独决策。
- **B 技术独立，但需先定语言规则**：guard、脱敏与名字审计应共用同一匹配器；动手前定支持语言、全半角归一化与拉丁词边界，中文嵌名仍按子串匹配。未定前不做，避免规则反复。
- **D 牵连大，整体留后**：跨动作参数、lookup、client-view/web、seed 与词缀；其中词缀内部 actor 目标仍用名字，可单拆成稳定 id／signatureSeq 清理，与多语言无关。
- **F 依附前几项**：每清一项时顺手补该阶段多语言用例，不单独清。

待定：

- 支持语言范围（中文／英文，是否日文等）→ 决定阶段 B 的分词与全半角归一化策略。
- 未命名/重名展示文案的具体写法与是否需要按语言本地化。
