# LLM 输出多语言健壮性

| 阶段 | 做什么 | 触发 |
| --- | --- | --- |
| D | 非 actor 目标的稳定引用：道具、锚点、舞台名按需迁 ID；词缀内部 target 名等也归这里评估 | 与多语言内容一起评估 |

现状命中点：

- 词缀内部目标名：[run.ts](../apps/server/src/game/agents/affixes/run.ts)、[tools.ts](../apps/server/src/game/agents/affixes/tools.ts)
- 其他显示名精确匹配：[lookup/index.ts](../apps/server/src/game/lookup/index.ts)、`fit.ts`、`use.ts`、`stage-turn/arbitrate.ts`

评估：

- **D 牵连大，整体留后**：跨动作参数、lookup、client-view/web、seed 与词缀；其中词缀内部 actor 目标仍用名字，可单拆成稳定 id／signatureSeq 清理，与多语言无关。

待定：

- 未命名/重名展示文案的具体写法与是否需要按语言本地化。
