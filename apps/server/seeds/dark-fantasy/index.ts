import { assembleWorld } from "../assemble";
import { BELL_MONASTERY } from "./bell-monastery";
import { BROKEN_BRIDGE_INN } from "./broken-bridge-inn";
import { CROW_GRAVE } from "./crow-grave";
import { DARK_FANTASY_PREMISE } from "./premise";

/**
 * 「黑暗奇幻」世界前提下的三个剧本：枯钟修道院、鸦葬岗与断桥客栈。
 *
 * 世界前提来自 `./premise`、全局规则来自 `../global-rules`、世界职能口径在 `../world-functions/` 共享；
 * 剧本提供舞台、角色、连接，职能宪法由装配层用同一份世界前提统一渲染。
 * 知识库与剧本 1:1 绑定；黑疖病是跨剧本共享的世界事实，由各剧本知识库分别收录，不进世界前提。
 */
export const BELL_MONASTERY_WORLD = assembleWorld(
  { worldPremise: DARK_FANTASY_PREMISE },
  BELL_MONASTERY,
);
export const CROW_GRAVE_WORLD = assembleWorld({ worldPremise: DARK_FANTASY_PREMISE }, CROW_GRAVE);
export const BROKEN_BRIDGE_INN_WORLD = assembleWorld(
  { worldPremise: DARK_FANTASY_PREMISE },
  BROKEN_BRIDGE_INN,
);
