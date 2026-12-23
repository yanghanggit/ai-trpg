# LLM 输出字符串协议与多语言健壮性

主链路走工具调用，但以下逻辑依赖 LLM 输出字符串里的特殊格式、正则或子串匹配；英文／多语言下会误伤、漏检或丢动作。

| 阶段 | 做什么 | 触发 |
| --- | --- | --- |
| A | 地址协议解耦：`#编号` 只留在控制面与工具参数，不再扫描自然文本里的 `#\d+` | 开始做多语言前 |
| B | 世界面守卫：名字泄漏与脱敏不用裸子串，按语言边界／归一化匹配；英语短名不能再误伤普通词 | 开始做多语言前 |
| C | 词缀见证模板：`{source}` 等占位符改成结构化字段或分段模板，不再解析自由文本里的花括号 | 词缀 agent 换语言前 |
| D | 工具参数目标从显示名迁移为稳定 ID／ref；名字只留在认知与展示层 | 与 A 同批商量 |
| E | 口语例句标签：逗号分隔改数组；跨语言标签不再靠精确字符串交集命中 | 有英文内容包时 |
| F | 补多语言回归用例：英文短名子串、`#2` 台词、全角标点／花括号、翻译后的标签 | 每阶段落地时 |

现状命中点：

- `actions/*` 台词、环境、材料、外观、尸体条件、状态效果文本：[guard.ts](../apps/server/src/game/kernel/addressing/guard.ts)、[syntax.ts](../apps/server/src/game/kernel/addressing/syntax.ts)
- 名字审计与压缩摘要拒绝：[match.ts](../apps/server/src/game/name-audit/match.ts)、[audit.ts](../apps/server/src/game/agents/compact/audit.ts)
- 词缀见证模板：[item-schema.ts](../apps/server/src/game/world-definition/item-schema.ts)、[witness.ts](../apps/server/src/game/settlement/witness.ts)、[run.ts](../apps/server/src/game/agents/affixes/run.ts)
- 显示名精确匹配：[lookup/index.ts](../apps/server/src/game/lookup/index.ts)、`fit.ts`、`use.ts`、`stage-turn/arbitrate.ts`
- 例句标签：[speech-examples.ts](../apps/server/src/game/memory/speech-examples.ts)

待定：

- 是否保留 `#编号` 作为工具参数协议；若保留，哪些面绝不允许扫描 #。
- 世界面文本是否允许出现角色名；脱敏按词边界、语言分词还是别名表。
- 词缀模板是否直接结构化，还是保留模板但占位符由独立布尔字段选择。
- 工具参数是否全面迁移稳定 ID，旧客户端要不要兼容期。
- 支持语言范围（中文／英文，是否日文等）→ 决定大小写、分词与全半角归一化策略。
