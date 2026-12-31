import { assembleWorld } from "../assemble";
import { HUNTING_FANTASY_SETTING } from "./campaign";
import { WOODLAND_HUNTING_GROUND } from "./woodland-hunting-ground";

/**
 * 「狩猎奇幻」战役的最小测试剧本：林间猎场。
 *
 * 战役设定来自 `./campaign`、全局规则来自 `../global-rules`、有题材差异的世界职能口径在
 * `./agents/`（压缩、回顾与对话审核在 `../agents/` 共享）。
 */
export const WOODLAND_HUNTING_GROUND_WORLD = assembleWorld(
  { campaignSetting: HUNTING_FANTASY_SETTING },
  WOODLAND_HUNTING_GROUND,
);
