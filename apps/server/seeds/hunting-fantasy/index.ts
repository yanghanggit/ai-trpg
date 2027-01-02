import { assembleWorld } from "../assemble";
import { HUNTING_FANTASY_PREMISE } from "./premise";
import { WOODLAND_HUNTING_GROUND } from "./woodland-hunting-ground";

/**
 * 「狩猎奇幻」世界前提下的最小测试剧本：林间猎场。
 *
 * 世界前提来自 `./premise`、全局规则来自 `../global-rules`、世界职能口径在 `../world-functions/` 共享。
 */
export const WOODLAND_HUNTING_GROUND_WORLD = assembleWorld(
  { worldPremise: HUNTING_FANTASY_PREMISE },
  WOODLAND_HUNTING_GROUND,
);
