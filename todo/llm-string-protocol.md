# LLM 输出字符串协议与多语言健壮性

主链路走工具调用，但部分逻辑仍依赖 LLM 输出字符串里的特殊格式、正则或子串匹配。先做“# 退出协议”，其余阶段等这一步落地后再推进。

## 第一阶段：# 退出协议（待确认后执行）

目标：机器引用只用结构化数字字段，不再用任何字符串标记表示系统引用；名字只保留观察者相对的认知与展示；自然语言文本不再因为出现 `#` 被拒绝或改写。

原则：

- 不换成 `@12`、`<actor seq="12"/>`、`⟦12⟧` 等字符串语法，直接使用整数参数 `targetSignatureSeq`。
- 控制面名单对每个当前可见 actor 都给出 `targetSignatureSeq` 与外观；叙述与展示只写名字，或在未命名/重名时写“未命名者”加外观，不把序号写进自然语言。
- 序号是每回合从当前状态重新渲染的控制面指针，不是角色记忆；A 不认识 B 时仍可凭名单里的序号与外观保持未命名地交互。
- 观察者相对命名、重名合法、未命名可指认、系统引用不污染世界面、传送与问路的知识边界都保持不变。
- 开发期不留兼容期：旧 `#12` 参数、旧快照和旧本地库可直接重置。

### 动作清单

1. 定义 `SignatureSeq` branded type 与 `parseSignatureSeq`；新增结构化 `Address`（`signatureSeq`、`name?`、`appearance`、`isSelf`、`displayLabel`），删除 `token: string`。
2. 重写 `kernel/addressing`：删除 `syntax.ts` 的 `#` 正则与 helper；`projection.ts` 只产出结构化地址（`signatureSeq`、观察者称呼、外观、展示文案）；当前环境与工具列表为每个可见 actor 渲染“目标序号 + 外观”的控制面条目，叙述与守卫只消费展示文案；`guard.ts` 不再检查或替换 `#\d+`，删除 `assertNoSystemReference`，只保留名字与舞台名守卫（名字子串问题归后续阶段 B）。
3. 动作类型与工具参数：`targetActorHandle(s)` 全部改为整数 `targetSignatureSeq(s)`；当前可见 actor（含自己与尸体）都在控制面名单里带序号，工具 schema 使用整数 `enum`；`recognizeIdentity` 改 `targetSignatureSeq` + `name`；同步 `IdentityBinding`、计划会话与 trace。
4. 解析与查找：当前舞台内按 `signatureSeq` 解析可见 actor；删除 `resolveVisibleActorIn` 的字符串分支与 `findSignatureByHandleInWorld`；隐匿与舞台范围校验不变；`teleport` / `route` / `call` 仍只认真名。
5. 调用方迁移：`player/turn.ts`、web／mock、`cli/agent-game`、`cli/agent-api`、client-view、snapshot；玩家端提交与展示都改序号/id，不出现 `#` 协议；玩家输入仍可按玩家视角用名字或 id 解析，但先归一成 `signatureSeq` 再进结算，删除 `#编号` 简写与 `normalizePlayerTargets` 的地址归一链路。
6. 移除 `#` 限制：角色名、材料名、锚点、模板、尸体条件、状态效果文本允许出现 `#`；`parseSignatureName` 与内容 schema 只拒空值和控制字符；`drop` / `corpse` / `affixes` / `witness` 的 `#` 检查全部删除。
7. 重写运行时 system prompt 与工具描述（它们不是文档，是模型实际看到的契约）：
   - `seeds/global-rules.ts` 的「名字」一节：删掉“名字就是地址”和 `#编号` 占位地址说法，改为名字是观察者相对的认知与展示、目标序号是控制面选择字段、未命名/重名用纯展示标签、未探明舞台不可作端点。
   - 注意 `globalRules` 在建局时快照进 `worlds.global_rules`，并同时经 `buildActor/Stage/WorldSystemPrompt` 与 `renderFunctionPrompt` 进入各世界职能 system prompt；改完需新建局验证。
   - 同步所有含 `#编号`／`#序号` 的运行时文本：`actions/*` 工具描述、`actor-turn/tools.ts`、`prompt-hints.ts`、`identity.ts`、`stage-turn/prompt.ts`、`stage-turn/tools.ts`、`memory/prompts.ts`、`route/describe.ts`、`create-game/observations.ts`、`lookup` 报错、player 路由描述与 CLI 选项描述。
8. 更新文档：改 `naming`、`information-disclosure`、`teleport`、`stage`、`seed-authoring`、`terminology`、`agents`、`data-driven` 等文档里的 `#编号`／`#序号` 说法。
9. 补验收用例并全量检查：英文台词 `room #2` 通过；名字 `C#` 合法；各文本字段含 `#` 不再被拒；A 不认识 B 时，名单给出 B 的 `targetSignatureSeq` 与外观，A 可在不命名 B 的情况下 `say` / `strike` / 后续再指认，下一回合 B 仍在场时同一序号仍可用；重名角色用序号可指认；隐匿或不在场序号被拒；传送／问路／call 边界不变；新局 `system prompt` 不再承诺 `#编号`；仓库内不再有协议性的 `#\d+`、`targetActorHandle`、`handleOf` 等残留。

### 明确不做

- 名字泄漏与脱敏的裸子串匹配（阶段 B）。
- 词缀见证模板的 `{source}` 等占位符（阶段 C）。
- 道具、锚点、舞台名等非 actor 目标迁稳定 ID（阶段 D）。
- 口语例句标签的语言匹配（阶段 E）。

## 后续阶段

| 阶段 | 做什么 | 触发 |
| --- | --- | --- |
| B | 世界面守卫：名字泄漏与脱敏不用裸子串，按语言边界／归一化匹配；英语短名不能再误伤普通词 | 第一阶段之后 |
| C | 词缀见证模板：占位符改成结构化字段或分段模板，不再解析自由文本里的花括号 | 词缀 agent 换语言前 |
| D | 非 actor 目标的稳定引用：道具、锚点、舞台按需迁 ID；名字只留在认知与展示层 | 与多语言内容一起评估 |
| E | 口语例句标签：逗号分隔改数组；跨语言标签不再靠精确字符串交集命中 | 有英文内容包时 |
| F | 多语言回归用例：英文短名子串、全角标点／花括号、翻译后的标签 | 每阶段落地时 |

现状命中点：

- `actions/*` 台词、环境、材料、外观、尸体条件、状态效果文本：[guard.ts](../apps/server/src/game/kernel/addressing/guard.ts)、[syntax.ts](../apps/server/src/game/kernel/addressing/syntax.ts)
- 名字审计与压缩摘要拒绝：[match.ts](../apps/server/src/game/name-audit/match.ts)、[audit.ts](../apps/server/src/game/agents/compact/audit.ts)
- 词缀见证模板：[item-schema.ts](../apps/server/src/game/world-definition/item-schema.ts)、[witness.ts](../apps/server/src/game/settlement/witness.ts)、[run.ts](../apps/server/src/game/agents/affixes/run.ts)
- 显示名精确匹配：[lookup/index.ts](../apps/server/src/game/lookup/index.ts)、`fit.ts`、`use.ts`、`stage-turn/arbitrate.ts`
- 例句标签：[speech-examples.ts](../apps/server/src/game/memory/speech-examples.ts)

待定：

- 第一阶段执行前确认：是否按上面“控制面序号 + 叙述展示文案”分离的方案直接落地。
- 第一阶段落地后确认：未命名/重名展示文案的具体写法与是否需要按语言本地化。
- 支持语言范围（中文／英文，是否日文等）→ 决定阶段 B 的分词与全半角归一化策略。
