import type { Database } from "../../db/pool";
import { type DeathReport, getGameMeta } from "../../game";
import { declareDeathsAfterAction } from "./declare";
import { type CorpseTaskOptions, settleDeclaredDeaths } from "./task";

/**
 * 维护入口：同步逐人收尾本局所有 hp 归零且未宣布的 actor
 * （宣布 → 情景条件 → 尸体外观 → 掉落）。
 *
 * 走作业的编排路径是 `settleDeathsAfterTurn`；这里的每具尸体当场跑完。
 */
export async function settleDeaths(
  db: Database,
  gameRef: string,
  options: CorpseTaskOptions = {},
): Promise<{ deaths: DeathReport[] }> {
  const game = await getGameMeta(db, gameRef);
  const declared = await declareDeathsAfterAction(db, game.id, null, options);
  await settleDeclaredDeaths(db, game.id, declared.deaths, options);
  return { deaths: declared.deaths.map((entry) => entry.report) };
}
