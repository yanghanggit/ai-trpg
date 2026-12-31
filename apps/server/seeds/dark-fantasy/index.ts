import { assembleWorld } from "../assemble";
import { BELL_MONASTERY } from "./bell-monastery";
import { BROKEN_BRIDGE_INN } from "./broken-bridge-inn";
import { DARK_FANTASY_SETTING } from "./campaign";
import { CROW_GRAVE } from "./crow-grave";

/**
 * 「黑暗奇幻」战役的三个剧本：枯钟修道院、鸦葬岗与断桥客栈。
 *
 * 战役设定来自 `./campaign`、全局规则来自 `../global-rules`、有题材差异的世界职能口径在
 * `./agents/`（压缩、回顾与对话审核在 `../agents/` 共享）；剧本提供舞台、角色、连接，以及构建时定档的 agent 宪法。
 * 知识库与剧本 1:1 绑定。黑疖病是战役层共享设定。
 */
export const BELL_MONASTERY_WORLD = assembleWorld(
  { campaignSetting: DARK_FANTASY_SETTING },
  BELL_MONASTERY,
);
export const CROW_GRAVE_WORLD = assembleWorld(
  { campaignSetting: DARK_FANTASY_SETTING },
  CROW_GRAVE,
);
export const BROKEN_BRIDGE_INN_WORLD = assembleWorld(
  { campaignSetting: DARK_FANTASY_SETTING },
  BROKEN_BRIDGE_INN,
);
