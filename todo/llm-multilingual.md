# LLM 输出多语言健壮性

| 阶段 | 做什么 | 触发 |
| --- | --- | --- |
| B | 世界面守卫：名字泄漏与脱敏不用裸子串；中文按子串，拉丁名按词边界，大小写与全半角归一 | 英语内容进入前 |
| D | 非 actor 目标的稳定引用：道具、锚点、舞台名按需迁 ID；词缀内部 target 名等也归这里评估 | 与多语言内容一起评估 |
| F | 多语言回归用例：英文短名子串、全角标点／花括号、大小写与全角归一 | 每阶段落地时 |

现状命中点：

- 名字泄漏与脱敏：[guard.ts](../apps/server/src/game/kernel/addressing/guard.ts)、[match.ts](../apps/server/src/game/name-audit/match.ts)、[audit.ts](../apps/server/src/game/agents/compact/audit.ts)
- 词缀内部目标名：[run.ts](../apps/server/src/game/agents/affixes/run.ts)、[tools.ts](../apps/server/src/game/agents/affixes/tools.ts)
- 其他显示名精确匹配：[lookup/index.ts](../apps/server/src/game/lookup/index.ts)、`fit.ts`、`use.ts`、`stage-turn/arbitrate.ts`

评估：

- **B 技术独立**：guard、脱敏与名字审计共用同一匹配器；语言范围已定中文与英语，中文嵌名按子串，拉丁名按词边界并做大小写与全半角归一。
- **D 牵连大，整体留后**：跨动作参数、lookup、client-view/web、seed 与词缀；其中词缀内部 actor 目标仍用名字，可单拆成稳定 id／signatureSeq 清理，与多语言无关。
- **F 依附 B**：名字匹配落地时补该阶段多语言用例，不单独清。

待定：

- 未命名/重名展示文案的具体写法与是否需要按语言本地化。
