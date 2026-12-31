# 世界前提（原战役设定）正名与单源装配

`campaignSetting` 实际承载的是「跨剧本不变的世界前提、题材包络与生成边界」，不是一次战役或一条故事线。当前名称、文档措辞与装配路径都容易把它误读成剧情层内容，也让设定字符串存在两个真源。

## 已知问题

- **名称与语义偏差**：`campaign` / 「战役设定」容易被读成一次游玩的战役；实际它进入所有世界面 agent 的 system prompt，是所有剧本共享的共同宪法。术语表禁用「世界观」是对的，但「战役设定」仍不是最准确的正名。
- **边界未写死**：「对世界有一个基本介绍」容易演变成百科或上帝视角。这个字符串只应写本体论骨架、生成边界、风格尺度与现实素材转译规则；具体地名、人物、历史、剧情、秘密、当前状态、机制契约都不该进来。
- **共同前提 vs 共同知识未分开**：例如 `dark-fantasy/index.ts` 注释称「黑疖病是战役层共享设定」，但它实际在各剧本知识库中。共享的可检索事实不应因为「跨剧本」就塞进世界前提；只有所有世界面 agent 都必须遵守的约束才进这个字符串。
- **双装配入口**：每个剧本文件先用设定字符串 `renderFunctionPrompts(...)`，`index.ts` 又通过 `assembleWorld` 传同一份设定。两处若漂移，不变量只检查 function prompt 是否包含 `world.campaignSetting` 这个 substring，挡不住传入另一份近似文本。
- **注入范围表述要准确**：它进入「世界面 agent 的宪法层」，不是所有 LLM 调用。任务提示词、观察、工具描述、框架工具都不应带它；带记忆实体的 memory 第一条是含它的 system prompt。

## 正名方案

- 推荐标识符 `worldPremise`，中文正名「世界前提」；备选 `setting` / 「共同设定」。
- 保留「世界前提」作为唯一正名，不用「世界观」；若仍保留 `campaign` 一词，只允许它表示「共享同一世界前提的内容家族」，不再作为这个字符串的名字。
- 同批更新，不留别名（按仓库约定不写兼容层）：
  - 类型/字段：`World.campaignSetting` → `World.worldPremise`，`Campaign` / `Script`、`WorldFunctionSource`、`WorldState`、restore/snapshot schema、OpenAPI 生成物。
  - 数据库：`worlds.campaign_setting` → `worlds.world_premise`；决定迁移还是开发期重置，旧局文本保持冻结语义。
  - seeds：`*/campaign.ts` → `*/premise.ts`（或 `setting.ts`）；四个剧本不再各自 import 设定来渲染职能提示词。
  - 提示词标题与文档：`## 战役设定` → `## 世界前提`；同步 `docs/terminology.md`、`data-driven.md`、`agents.md`、`seed-authoring.md`、`dialogue-audit.md`、`recap.md` 等，并更新废弃说法表。
  - 内容写作原则：在 `seed-authoring.md` 明确「只写前提与边界，不写共同知识、剧情事实、专名、秘密与机制」；给出正反例与判断标准（换剧本仍成立？写进 system 会不会变成所有人已知？删掉会不会退回现实常识？）。

## 单源装配方案

- 剧本只提供**职能口径 specs / 覆盖项**，不再自己调用 `renderFunctionPrompts`；由 `assembleWorld(premise, script)` 或同层 helper 用同一份 `worldPremise` 与 `GLOBAL_RULES` 统一渲染 `functionPrompts`。
- 外部 JSON 仍可直接提供已渲染的 `functionPrompts`；解析层保留「每个职能宪法必须包含世界前提与全局规则」的校验，作为外部内容兜底。
- 建议增加结构断言：种子产出的每个 function prompt 都由同一 `worldPremise` 渲染（或至少检查所有键含同一段世界前提与全局规则），避免只靠 substring 漏掉近似文本。
- 同步 `test-world.ts`、`campaign-context.test.ts`、`world-definition.test.ts`、`prompt-markdown.test.ts`、`recap.test.ts` 等测试。

## 验收

- 全仓搜索不到 `campaignSetting` / 旧中文「战役设定」残留（历史 todo 除外）。
- 任一剧本只声明一次世界前提；改一处即同时影响 world/stage/actor/世界职能/外观/回顾/对话审核的宪法。
- 建局导出的 `var/prompts` 与 memory 第一条逐字一致，且所有世界面 system prompt 都包含同一份世界前提；任务提示词与框架工具不含它。
- 用现有两个内容包各跑一遍 `agent:game` 与 `agent:api`：建局、prompt 导出、memory 导出、推进与 world 裁决正常。

## 待定

- 最终正名选 `worldPremise`（世界前提）还是 `setting`（共同设定）。
- 文件名是 `premise.ts` 还是保留更短的 `setting.ts`。
- 数据库列重命名走迁移，还是开发期按「不迁历史局」直接重置。
