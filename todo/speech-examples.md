# 口语例句体系（speechExamples）

为每个角色提供独立的**口语例句库**，只服务语言风格：system prompt 保留宏观口语设定，例句随内容包入库、运行时按动作注入 actor 记忆。它与事实型个人知识分开，不参与 `recall_self`，不进入公共事件与舞台观察。

## 已定设计

- **内容字段**：`ContentPack.speechExamples?: Record<actorKey, SpeechExample[]>`，与 `personalKnowledge` 平级，按 actor key 绑定；可为空或整个省略。
- **条目形状**：`{ text: string; actions?: DialogueActionKind[]; tag?: string }`。`actions` 缺省表示对 `say` / `whisper` / `announce` / `call` 都适用；`tag` 是分类标签（如推脱、示好、威胁），只用于展示与选句过滤。
- **存储隔离**：独立 collection `actor-style:<contentKey>:<contentVersion>:<actorKey>`，`docType` 为 `speech_example`，不和个人知识同 collection；复用 `vector_documents` / 内容 hash / 同步清理，但运行时不做向量检索。
- **选句 input**：不使用刚说出的整句台词做语义 query。按「对话动作类型 + 内容标签」过滤，演员自己的例句按作者顺序轮转，排除最近注入过的 hash；没有匹配项时回退到同 actor 任意对话例句；空库直接跳过。确定性、可测试、无 embedding/rerank 额外调用。
- **注入时机**：一个回合里只要有成功的对话型动作（`say` / `whisper` / `announce` / `call`），在落账事务内追加**一条**例句记忆（每回合最多一条，取第一个成功对话动作的类型）；拒绝或没有对话动作不注入。
- **记忆形态**：新增 `MEMORY_KINDS.speechExample = "speech_example"`，正文标题为 `# 语感参考（不是本局事实，不要照抄）`，非承载现场附注（加入 `NON_CARRIER_KINDS`）。
- **compact / 审计**：与知识检索记忆同口径——compact 时忽略并丢弃，不进摘要、不回填；名字审计默认跳过；不写公共事件、不写舞台/世界记忆、不出现在感知日志。
- **提示词审计**：注入文本进入模型上下文，登记到 `src/dev/prompt-sites.ts` 的 `PROMPT_INJECTIONS`。
- **system prompt 不变**：只说宏观语言风格；不把角色例句塞进 system prompt，也不为角色另写示例索引。

## 实施清单

1. **内容契约与校验**
   - `src/content-pack.ts`：新增 `SpeechExample` / `SpeechExamples` 类型与 `speechExamples` 字段解析；校验 actor key 存在、正文非空、`actions` 只含四种对话动作且非空、同 actor 内正文不重复、条目不带 `access`。
   - 错误信息沿用现有中文风格，保留「空/省略」合法。

2. **种子与内容样例**
   - 例句单独成 `*.speech.ts`（与 `*.knowledge.ts` 同级），由 `seeds/index.ts` 绑进内容包；先给断桥客栈的温娜、戈特、旅人各写少量例句，覆盖不同 action 与标签，供 e2e 验证；数量可多可少，不强制与知识条目一一对应。
   - 其它剧本不强制补，未配置时行为等同空库。

3. **存储与同步**
   - `src/rag/knowledge.ts`：新增 `speechCollection(contentKey, contentVersion, actorKey)`。
   - 新增例句同步入口（复用 hash / prune / 模型与词法对账语义），写入 `docType: "speech_example"`，`metadata` 保存 `tag`、`actions`、作者顺序 `order`。
   - `game-ops/play.ts` 的建局同步：`CreateGameOpInput` 增加 `speechExamples`，建局前与世界/个人知识一起按需同步，失败不建局。
   - `cli/agent-game/commands/game.ts` 与 HTTP `routes/games.ts` 的建局内容加载：透传 `speechExamples`。
   - `scripts/rag.ts`：`ingest` / `check` 覆盖例句 collection，输出与个人知识同形（可分开列 `speech`）。

4. **选句与落账注入**
   - 新增 `src/game/memory/speech-examples.ts`（或同级模块）：
     - 按 actor 的 style collection 读取条目与 metadata；按 action kind 过滤（未声明 `actions` 视为通用）；按 `order` 轮转并跳过 actor 记忆中最近已注入的 hash；全部命中过则从头循环。
     - 提供 `renderSpeechExample` 与稳定的 metadata（`kind`、`hash`、`actionKind`）。
   - `settle-plan`：成功落账对话动作后，在同一事务内追加一条 `speech_example` 记忆；每回合最多一条；空库或无匹配不写。玩家直接动作与 agent 回合共用这条路径。
   - `memory/kinds.ts`、`settle-plan/plan.ts` 的 `NON_CARRIER_KINDS` 同步登记。

5. **生命周期与审计**
   - `agents/compact`：`speech_example` 与两类知识检索一样在压缩时忽略并丢弃（补测试）。
   - `name-audit/config.ts`：`DEFAULT_SKIP_KINDS` 增加 `speech_example`。
   - `dev/prompt-sites.ts`：`PROMPT_INJECTIONS` 登记例句注入入口。
   - 不新增公共事件、观察、感知日志条目。

6. **测试**
   - 内容包校验：合法样例、未知 actor、空正文、非法 action、重复条目。
   - 同步：写入、内容 hash 去重、改文/删条目清理、模型过期同步；actor 间 collection 隔离。
   - 选句：动作过滤、通用回退、轮转、最近去重、空库无副作用、每回合最多一条、拒绝/无对话不注入。
   - 记忆与 compact：标题与 metadata、`NON_CARRIER` 不带 `# 当时`、compact 丢弃、name-audit 跳过、prompt-sites 守卫。
   - `recall_self` / `query` 不返回例句，公共事件与舞台/世界记忆无例句。
   - e2e：用 `broken-bridge-inn` 建局，玩家 `say` 后 tick，检查 NPC 记忆出现语感参考且下一回合风格受影响。

7. **文档（docs/）**
   - 这是一个独立设计概念，按 `docs/README.md` 的「何时新建文档」新建 `docs/speech-examples.md`：写清它是风格样本而非事实、与 system prompt（宏观风格）/个人知识库（`recall_self` 事实）/actor memory（对话动作后的注入与 compact）的边界，以及为什么按动作类型与标签轮转选句而不做语义检索；不写字段、默认值、命令等自述产物。
   - `docs/README.md`：索引加「口语例句」条目。
   - `docs/personal-knowledge.md`：补与例句库的边界——例句不是私人旧事，不进 `recall_self`，只服务语言风格。
   - `docs/actor-actions-memory.md`：补对话动作后的例句注入记忆、例句不是本局事实、compact 丢弃与不公开。
   - `docs/seed-authoring.md`：文件表增加「口语例句」文件及其只放/不放，说明口语短句不承载事实、当前状态、秘密与真名。
   - `docs/terminology.md`：补「口语例句 / 语感参考」正名；`docs/rag.md` 只在需要防止误读时加一句边界与交叉引用，不复制规则。
   - 收尾跑 `node .pi/skills/docs-writing/scripts/check-docs.mjs` 与 `pnpm lint:md`；完成后从 `todo/README.md` 删除本条目。

## 范围外

- 不做运行时生成例句或从对话中自动积累例句。
- 不把台词整句送入向量检索，不为例句调用 embedding/rerank 精排。
- 不改 system prompt 的分层与宏观风格写法。
