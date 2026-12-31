# 世界职能口径重构

状态：待确认方向，未动手。

## 现状

- 两个战役目录各自有一份 `agents/`，每份四个文件：`affixes.ts` / `story.ts` / `compact.ts` / `dialogue-audit.ts`；`index.ts` 显式收进 `WORLD_FUNCTIONS`。
- 内容层只提供 `profile` / `constraints` / `variants`；职能名、`label`、`duty`、段落排版在 `apps/server/seeds/world-function-prompts.ts`。
- 装配发生在剧本构建时：`renderFunctionPrompts(WORLD_FUNCTIONS, { campaignSetting, globalRules })` → 完整 `functionPrompts` 快照 → 建局入库 → 运行时只读。
- 运行时统一走 `worldFunctionPrompt(world, fn, ownerType?)`：`compact.<主体>` 优先，缺失回落主宪法。
- `worldSchema` 要求四个主键必填、变体可选；`checkFunctionPrompts` 守职责／战役设定／全局规则／本职能四节齐全。
- 只有 `compact` 允许按主体分口径（`FUNCTION_PROMPT_VARIANTS` 闭集：`compact.actor` / `compact.stage` / `compact.world`）。

## 两个战役的实际差异

- `affixes.profile`：因果词表不同（黑暗奇幻＝血、锈、鼠患、钟声；狩猎奇幻＝风雪、泥泞、皮革、兽迹）。
- `story.profile`：仅「冷峻」／「朴素」一字之差；`constraints` 逐字相同。
- `dialogueAudit.profile`：题材语汇、出界物（狩猎奇幻多火器与蒸汽机械）、角色腔调来源不同；`constraints` 的底线与判定结构几乎相同。
- `compact`：主口径只差一句「时令、路途与随身器物都按原文的样子留着」；`actor` 变体两战役逐字相同。
- 两战役都不定义 `compact.stage` / `compact.world`，回落主宪法。

## 观察到的问题

- 大量重复：`compact` 完整保留／删除清单、`actor` 变体全文、`story.constraints`、`dialogueAudit` 判定与底线结构，逐战役复制。
- 与 `docs/data-driven.md` 不一致：文档说职能口径是战役内容、剧本只能按条覆盖；实际 `campaign.ts` 只有 `campaignSetting`，口径放在战役目录 `agents/` 却由各剧本手动装配，且没有任何按剧本覆盖单条口径的机制（三个黑暗奇幻剧本共用同一份 `WORLD_FUNCTIONS`）。
- 变体闭集只为 `compact` 开口，但类型已用 `MemoryOwnerType` 泛化，schema 与守卫仍按闭集。
- `profile` 与 `campaignSetting` 语义重叠（如 `dialogueAudit` 的现代词禁令、`affixes` 的因果词表）。
- 装配点是剧本而非战役：同一战役多个剧本重复执行同一份装配。
- 快照按设计落到每个 `World`，但「内容从哪来、何时装配」目前由剧本作者手写。

## 待确认

- 重构方向：a) 消除战役间重复文本；b) 口径上移到战役层并补「剧本按条覆盖」；c) 放宽变体闭集；d) 调整 `World.functionPrompts` 存储／装配形态。
- 是否同步修订 `docs/data-driven.md` / `docs/agents.md` 的归属描述。
