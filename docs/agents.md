# Agent 与工具

分类只回答两件事：吃不吃世界宪法、记不记得上一轮。吃宪法的都在世界面，只服务框架自身的是框架工具。题材与触发方式会变，这两问不会。

## 世界面

### 记忆实体

拥有独立 memory 的实体 agent，即 `MEMORY_OWNER_TYPES` 登记的三类：world、stage、actor。身份、设定与长期状态由自己的 memory 承载，system prompt 是宪法；一局里可以有很多个，按实体逐个推进，事务、快照与 compact 都以 owner 为单位。

### 世界职能

世界级单例，与 world 平级但没有 memory。宪法在自己那一份文本里，三段：**职责**（产出什么）、**世界宪法**（战役设定与全局规则）、**本职能**（这件事在这个世界里怎么判、写到什么尺度、哪些专名要保住）。宪法在内容层定档、是**开局快照**：改代码或内容都不影响进行中的局。

输入由调用方现场组装（可跨多个实体、事件流或道具），产出是世界面文本、判定，或对某个记忆实体 memory 的改写。每种职能只有一份实现。

宪法通常一份职能一段，但压缩是例外：它作用于某个主体的记忆，三类主体记住的东西不同（actor 是感知与认知，stage 是环境仲裁，world 是通知与裁决），所以允许按 `compact.<主体>` 再分口径。细分键可选，内容层不写就回落到该职能的主宪法，调用方不必知道这次用了哪一份。

### 旁路

不新建实体，只借某个记忆实体的一份记忆做一次推理，因此不重复携带设定——它直接沿用目标的宪法。产物写回目标实体的是尸体留下的材料，属运行流程；只回给调用方的是只读探针，让内容自己开口。

### 无状态渲染

不吃任何人的记忆，也不记上一轮；宪法由引擎按局装配（战役设定与全局规则），输入是本轮的几个状态分量。外观属于这一类：它是锁定公式的渲染端，同输入即同输出，所以可以按输入哈希直接命中。

## 框架工具

世界面之外，既不持记忆也不吃设定：换一份 seeds 不需要改它一行。判据问它自己的口径，不是输入——**可以读、搬运、检查内容，但不能被内容定义**。名字审计读的是含世界内容的记忆，规则却与题材无关，注入设定反而会把合法用法判成泄漏。名字带 audit 不代表同类：`dialogue-audit` 是吃设定的世界职能。

## 当前归属

| 类别 | 目录 | 职责 |
| ---- | ---- | ---- |
| 记忆实体 | `agents/world-turn` / `agents/stage-turn` / `agents/actor-turn` | 世界、舞台、角色各自的回合，各自推进 |
| 世界职能 | `agents/affixes` | 一次攻击里词缀造成了什么 |
| 世界职能 | `agents/story` | 把记忆与事件流整理成故事 |
| 世界职能 | `agents/compact` | 把超长记忆压成可继续用的短记忆 |
| 世界职能 | `agents/dialogue-audit` | 一句玩家台词能不能进入这个世界 |
| 旁路 | `agents/conditions` | 借角色记忆写出非穿戴的可见状态（姿态 / 表面 / 结构），写回 `actor_conditions` |
| 无状态渲染 | `agents/appearance` | 按公式渲染可见外观（活人 / 尸体同一条路径），写回实体；渲染器可替换，默认 LLM |
| 旁路 | `agents/death`（掉落） | 借死者记忆生成尸体留下的材料，写进尸体背包 |
| 旁路 | `agents/probe` | 借 actor / stage 记忆只读回答，只回调用方 |
| 框架工具 | `name-audit` | 检查 actor 记忆里的真名泄漏，无 LLM |

`game/` 分两层：世界面的各类都在 `game/agents/`（`bypass/` 是旁路共用的推理回路，跟着一起）；框架工具与其余模块平铺在 `game/` 根与 `game/kernel/`。

- `game/kernel/`：零 I/O 的内容形状与文本渲染——`types.ts`、`attributes.ts`、`limits.ts`、`addressing/`（谁能叫出谁）、`observation-text/`（观察文本）、`affixes.ts`（词缀形状归一）。除 `errors.ts` 与 `memory/kinds.ts` 两个零依赖常量外，它不 import 任何游戏模块；玩法与 agent 都可以依赖它，它不依赖回来。
- `game/` 根：动作与回合落账（`actions` / `settle-plan`）、一次命中动作的结算（`settlement`，快照 → 判定 → 落账 → 见证）、数值口径（`numbers`，现值聚合、属性换算、顺位口径与规则开关）、状态投影（`actor-state` / `stage-state` / `item-state`）、观察（`observations`）、读侧与寻址（`lookup` / `client-view` / `route`）、持久化与装配（`persistence` / `memory` / `game-state` / `create-game`）、内容校验（`world-definition`）、玩家接管（`player`）、框架工具（`name-audit`）。

目录名回答「哪一类」，不回答「属于哪个主题」：`numbers` 全是纯函数、`settlement` 全是构造与落账，两者之间没有上下位关系，所以平级。

`agents/` 只被外面驱动，反向调用只有四组：`settle-plan/` 调 `affixes` / `appearance` / `death`（推理端增量），`actions/` 调 `affixes`（静态词缀），`player/` 调 `dialogue-audit`（台词准入），`create-game/` 与 `world-definition/` 调 `appearance/form`（外观可用性校验）。新增反向边时改这一句——它登记的是「谁借了 agent 的一段纯逻辑」，不是允许 agent 反过来写状态。

分类也不看目录位置——框架文本审查在 `dev/`，文生图按要不要题材风格暂归世界职能，所以 `name-audit` 留在 `game/` 根、`imagegen` 在 `src/imagegen/`。

前两类有编译期枚举（`MEMORY_OWNER_TYPES` / `WORLD_FUNCTION_TYPES`），旁路没有：新增一个 LLM 调用时，先在这张表里定类，再决定它带不带 memory。

## Prompt 分层

- **system prompt** 是宪法与索引：记忆实体把宪法与内容写进长期 memory，不参与 compact；世界职能的是一份开局快照，另多一段职责（核心任务概述，不写工具细节）。两者都只写稳定且必须永远成立的内容。
- **任务提示词**（每轮 input）给本轮可见事实、当前状态与目标，以及工具之间的调度顺序。
- **工具描述**只写这个动作自身的契约：参数、效果与边界。

换一个工具就失效的写进工具描述；只对本轮或动作顺序有效写进任务提示词；与具体动作无关、整局都要成立的写进 system prompt。

### 工具构造

工具形状一律由 `build*Tool()` 返回，零参的也写成 builder，不导出共享常量。判据是这个工具的可见范围会不会随回合变化：会变的必然是函数，而工具列表逐回合装配，混进单例就会让装配处多出一条「哪些能改、哪些不能改」的规则。

参数只带本回合的可见范围（handles、舞台名、槽位），builder 不自己读 state：读取归回合装配，工具只负责把拿到的范围写成 `enum`。零参 builder 今天没有参数，明天可能就有——常量改函数要动所有调用点，加参数不用。

一个工具在代码里有三个名字，都要由 `function.name`（模型契约）派生，好让 trace 里看到的工具名能直接对上代码：builder 是 `build` + CamelCase，局部变量是 CamelCase + `Tool`、不缩写，多工具 bundle 的键名同局部变量。两个 agent 产出同名工具时，builder 加一个角色前缀区分。守卫是 `test/tool-naming.test.ts`。

工具名只在名字表里写一次：每个回合层一个 `tool-names.ts`（`ACTION_TOOL_NAMES`、`ACTOR_TOOL_NAMES`、`STAGE_TOOL_NAMES`、`WORLD_TOOL_NAMES`，以及词缀、外观、条件、掉落、故事各自的表）。builder 的 `name:`、提示词、工具报错文案都引用表——提示词要写的是「模型要调的那个名字」，写死字符串会在改名时留下读不到的旧词，也会让调用点难找。表的键是概念名，值是工具名；舞台那张另给 `StageActionKind` 的视图，好让「按能力出现」的提示词按 kind 取名字。`dialogue-audit` 的 `VERDICT_TOOL` 是下一段那种单用途常量。

永远不变、单用途、只有一个固定调用点的内部工具才用常量，如 `dialogue-audit` 的 `VERDICT_TOOL`。

## 记忆模块

记忆是 append-only 的事件与基线，不是状态缓存：环境、背包、位置由回合现拉，记忆只回答「发生过什么」与「开局是什么样」。读侧按 kind 过滤，不解析正文推断类别。

压缩把记忆折成一段摘要，摘要只负责叙述。少数认知是例外：路线结论在结构里没有副本（名字有 `signatureNames`，路线只有记忆），被摘要改写就等于丢了「某地怎么走、哪个地名认不认得」，所以压缩后按原文回填、按目的地去重、有上限。

代码按职责分文件，对外只经模块出口：注入文本只在一个文件拼装且不碰数据库，行与消息形态的转换只有一处，序号与读写只在存储层。

三条不变量：同一个 (game, ownerType, ownerId) 只有一条 memory；缺 memory 时 actor 侧尽力而为、stage 与 world 直接抛，这个差异由调用方决定而不是在存储层兼容；开场注入必须幂等，因为写入入口不止一个。

## 设定注入

`campaignSetting` 是每局的世界宪法。世界面内的 agent 都要拿到它，否则材质名与压缩后的术语会退回模型的世界外常识，而下游看不出题材越界。

设定是约束，不是剧情事实：记忆实体与世界职能都经各自的 system prompt 携带（世界职能的宪法另加它自己的一份口径），旁路直接沿用目标的宪法，无状态渲染由引擎装配一份只含设定与规则的样式包。框架工具是唯一不注入的一组。任务提示词只放本轮事实——内容不进任务层。

→ 参见：[数据库](database.md)、[舞台](stage.md)、[Actor 记忆](actor-actions-memory.md)、[数据驱动](data-driven.md)
