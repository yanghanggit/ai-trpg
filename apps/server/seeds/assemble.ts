import type { World } from "../src/game/world-definition/types";
import { GLOBAL_RULES } from "./global-rules";

/**
 * 战役级、跨剧本不变的内容。
 *
 * 战役设定给题材与边界；世界职能中有题材差异的口径在各自战役目录的 `agents/` 下。
 * 压缩、本局回顾与玩家对话审核与题材无关，放在 `./agents/` 共享；
 * 共享类型与装配排版在 `./world-function-prompts.ts`。
 */
export type Campaign = {
  campaignSetting: string;
};

/**
 * 一个剧本 = 战役下的一个故事切片。
 *
 * 它**不能**写 `campaignSetting` / `globalRules`：前者只来自战役文件，后者是所有
 * 战役共用的框架文本，由 `assembleWorld()` 统一补上。
 *
 * 世界职能的宪法由剧本自己给出——每个职能在剧本构建时定档，框架不代劳装配。
 */
export type Script = Omit<World, "campaignSetting" | "globalRules">;

/** 把战役内容套到剧本上，得到运行时使用的 World；剧本是唯一的变化点。 */
export function assembleWorld(campaign: Campaign, script: Script): World {
  return {
    ...script,
    campaignSetting: campaign.campaignSetting,
    globalRules: GLOBAL_RULES,
  };
}
