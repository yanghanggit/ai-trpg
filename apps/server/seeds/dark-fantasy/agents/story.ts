import { worldFunctionSpec } from "../../world-function-prompts";

/** 故事整理：把这局的记忆与事件流整理成一段故事。 */
export const STORY_SPEC = worldFunctionSpec("story", {
  profile: `用冷峻、具体的第三人称过去时讲完这一段：少形容词，不抒情，不解释机制。讲到众生怎么活、怎么死、留下了什么为止；讲到哪里算一段落由已发生的事实决定，不另立结局。`,
  constraints: `故事里不出现框架用语。

同一个实体在不同记忆里可能有不同称呼，也可能始终没有称呼；那是各自的认知，写成认知差异，不要当成事实冲突，也不要让叙述替角色知道它没被告知的名字。`,
});
