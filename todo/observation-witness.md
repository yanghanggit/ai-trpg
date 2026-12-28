# 观察与见证概念梳理

待定：走 A / B / C 哪个方案，受众表达统一成哪一个。定了再动手。

## 问题

核心概念宜少。「见证（witness）」与「观察（observation）」看着像两套并列体系，且同一件事有三套可见范围表达。

## witness 的覆盖范围

全仓只在词缀这一条链上用，没有第二个机制用它：

| 层 | 位置 |
| --- | --- |
| 内容 / 协议 | `AffixOp` 的 `{ kind: "witness" }`、`world-definition/item-schema.ts` 模板校验、种子内容 |
| 推理端 | `agents/affixes` 的 `record_witness` 工具、提示词、`AffixOperation` witness 分支 |
| 类型 / 渲染 | `kernel/witness.ts`（模板解析与渲染）、`settlement/types.ts` 的 `SettlementWitness`、`settlement/witness.ts` |
| 观察 metadata | `kernel/observation-text/types.ts` 的 `witness?` / `affixName?`（`StageEventMetadata` 继承） |
| 落账 | `settlement/apply.ts`、`agents/affixes/run.ts` |
| 文档 | `docs/affixes.md`「见证」小节、`docs/architecture.md` 一句 |
| 测试 | `test/witness-template.test.ts`、`test/affixes-*` 相关断言 |

## 它实际是什么

见证不是另一条投递通道。写一次见证 = 同一份模板按收件人渲染成四份：

1. 公共事件（`visibility: "stage"` 才写，可关）
2. 舞台记忆（上帝视角文本）
3. 舞台观察（走 `appendCustomObservation`）
4. 发起者行动反馈（返回给工具调用方）

与观察的差别只有两点：

- 输入形态是分段模板：文本段 + 引用段（`source` / `target` / `anchor` / `item`），引用由引擎按收件人渲染，推理端因此写不进真名；
- 固定扇出四份，含公共事件。

`renderWitness` 的返回值本身就是 `ObservationView`。

## 近义概念盘点

| 词 | 标识符 / 位置 | 回答什么 | 判定 |
| --- | --- | --- | --- |
| 观察 | `observations/`、`kernel/observation-text/`、`ObservationView` | 写给某 actor 记忆的一条按观察者渲染的事实 | 正概念 |
| 见证 | `kernel/witness.ts`、`settlement/witness.ts` | 词缀后果的分段模板与四份投递 | 词缀链专用；本质是观察的输入形态 |
| 感知 | `actor-state/perception.ts`（`perceived`） | 这个 actor 此刻看得见谁（隐匿投影） | 不写记忆，边界清晰 |
| 受众 | `Audience = { stage } \| { only, actorId }` | 一条观察的收件范围 | 与下面两个同义 |
| 可见性 | `MessageVisibility = "stage" \| "private"` | 一条公共事件默认给谁看，不决定入账 | 与受众同义的另一写法 |
| 见证可见范围 | witness `visibility: "stage" \| "target"` | 同上的第三种写法 | 第三套同义枚举 |
| 公共事件 | `game_messages` / `appendPublicMessage` | 上帝视角事实，不等于舞台公开 | 正概念 |
| 舞台记忆 | `appendStageMemory` | 写给 stage 的 `# 舞台事件` | 是「写给谁」，不是第三种文本类型 |
| 行动反馈 | `feedback` / `MEMORY_KINDS.actionFeedback` | 写给发起者，同一事实不重复写观察 | 是「写给谁」，不是第三种文本类型 |

## 问题点

- 同一件事三套表达：`Audience`（`stage` / `only`）、`MessageVisibility`（`stage` / `private`）、witness `visibility`（`stage` / `target`）。
- `settlement/witness.ts` 自己拼了公共事件 + 舞台记忆 + 观察三件套，与 `observations/` 模块平行；`renderWitness` 自己取 source / target 引用，与 `observation-text` 的 `address` / `mentionOf` 重复实现一套按观察者渲染与真名守卫。
- 词缀概念渗进通用 metadata：`ObservationMetadata.witness?` / `affixName?`。
- witness `visibility: "target"` 且目标是锚点时，观察回退成 stage 广播，但公共事件被关掉；语义靠条件分支隐性决定。
- 概念数：公共事件、记忆、观察、舞台记忆、行动反馈、见证共六个词；后三个其实只是「写给谁」的区别，「见证」只是词缀链的输入形态。

## 方案

### A：收口定位与实现（推荐先做；不改数据形状与工具名）

- 文档与术语：见证不列为与观察并列的概念，写成「词缀后果的观察模板」，去向仍是公共事件 / 舞台记忆 / 观察 / 行动反馈四份。
- `docs/terminology.md` 补登记「观察」「见证」的边界与不用别的说法。
- 实现：`settlement/witness.ts` 落账改成复用 observations 模块原语，渲染复用 `address` / `mentionOf` / `withAppearances`；`kernel/witness.ts` 只留模板解析与渲染。
- 受众表达统一成一个类型（三选一），另两个改成映射或删掉。
- 词缀 op 名、工具名、种子内容不改。

### B：把 witness 并进 observation 词族（改名）

- op `witness`、工具 `record_witness`、类型与文档统一改叫 observation 词族（如 `observe` / 观察模板），概念从六个降到五个。
- 代价：改种子内容、agent 工具名与提示词、测试与文档；「观察」原义是写给某人的结果，改后要区分「观察模板」与「观察」两个用法。
- 若做，和 [词缀与触发命名](affix-naming.md) 一轮改完。

### C：把 witness 升为通用原语（不推荐）

将来状态效果等机制若要写「带引用的可见后果」，复用同一模板与四份投递。今天只有一个使用者，升级通用原语等于凭空多一层抽象。

## 待定

- 走 A、B 还是 C（倾向 A；B 若要，和词缀命名一起改）。
- 受众表达统一到 `Audience`、`MessageVisibility` 还是新的一个名字。

## 动手时要做的

- 按选定方案改类型、实现与文档；行为不变。
- `pnpm typecheck:fast`、`pnpm lint`、`pnpm --filter @ai-trpg/server test:unit`、`node .pi/skills/docs-writing/scripts/check-docs.mjs`、`pnpm lint:md` 全绿。
