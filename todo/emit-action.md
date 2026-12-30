# 非语言公开声明 `emit`

新增固有回合动作 `emit`（中文「发出」）：向当前舞台发出无语言语义的公开表示——叫声、姿态、气味、光、威吓等。无目标、不是台词，属于对话类，`needsStage: false`。词取 `emit` 是为了抽象到「发出 / 散发」，不绑定动物或声音，后续可用于灵体、构装、异种、植物等非人设计。

兽类的用法：`say` 也不保留——`say` 的台词会被同舞台其他角色听见，仍是旁人可闻的语言行为；连同 `announce` / `call`，兽类都不声明。公开表达只用 `emit`；同类之间保留 `whisper` 密语。内容 profile 写明：对同族才用 `whisper` 清晰交流，对非同族只用 `emit`，绝不说人类语言。

清单：

- 内核：`kernel/actor-action.ts` 增 `EmitAction { kind: "emit"; message; tags? }`；`actions/tool-names.ts`、`actions/index.ts` 登记固有动作与对话类（占对话条数上限）。
- 动作层：新增 `actions/emit.ts`（`buildEmitTool` / `parseEmit` / `applyEmit`）；工具说明写清「写可见可闻的表示本身，不写翻译成人话的台词」，`message` 非空、`tags` 复用对话标签；`registry.ts` 注册，无目标、`needsStage: false`、按公开动作挂自动现身。
- 落账：新公共事件 kind `emit`（`MessagePayloadByKind`，受众舞台、无目标）；舞台广播写给当前舞台全体（发起者除外），渲染「{称呼引用}发出（舞台：…）：…」，metadata 标 `emit`；舞台记忆写 `eventKind: "emit"`；行动反馈「你发出（舞台：…）：…」。`emit` 不算台词，不挂 `dialogue` 元数据。
- 审核：`dialogue-audit` 四类台词不变，`name-audit` 不把 `emit` 当台词；待定：玩家控兽类时 `emit` 是否也走审核，防用非语言动作输出人话。
- 语感参考：动物例句的 `actions` 改标 `emit`（同族密语标 `whisper`）；决定 `emit` 落账后是否与对话共用选句与「语感参考」写入路径。
- 内容：`seeds/dark-fantasy/bell-monastery.ts` 的煤渣、坏运气、鼠王不声明 `say` / `announce` / `call`，加 `emit`、保留 `whisper` 与其余动作；三份 profile 补同类 / 异类规则；`bell-monastery.speech.ts` 兽类例句改标 `emit`（当前先只挂 `whisper` 占位）；核对 `bell-monastery.md` 验收表。
- 入口与契约：`player/request.ts`、`player/turn.ts` 支持 `emit`；路由 Zod schema → `pnpm gen:openapi` → `pnpm gen:api`；CLI 对齐（`player-emit`）；web 增加发出牌与草稿槽、事件流标签「发出」（`presentation.ts` / `contentSegments.ts` / `turnDraft.ts`）。
- 文档：`docs/action-classes.md` 对话类补 `emit`；`docs/terminology.md` 增「发出（`emit`）」条并写清不叫宣告 / 说话；相关记忆与观察标题同步 `docs/actor-actions-memory.md`、`docs/information-disclosure.md`。
- 测试：`emit` 非空校验、无目标、舞台广播（发起者不重复）、隐匿自动现身、舞台记忆、事件受众、例句挑选；改完跑 `pnpm typecheck`、`pnpm -C apps/server test:run`、`pnpm lint`、`check-terms.mjs`、`check-docs.mjs`。
- 待定：是否把 `whisper` 硬限制为同族（需要内容层声明同类标识并落进 actors 行与解析）；本轮先靠 profile 约束，还是同时做确定性拦截。
