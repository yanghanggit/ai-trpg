import type { Database } from "../../db/pool";
import { type DeathReport, getGameMeta, listCorpseTasks } from "../../game";
import { declareDeathsAfterAction } from "./declare";
import { type CorpseTaskOptions, settleCorpseTask, settleDeclaredDeaths } from "./task";

/**
 * 维护入口：同步补跑本局所有该收尾的尸体——先宣布未宣布的死者，再收尾
 * 已经宣布但还挂着的（上次没配推理服务、作业失败）。
 *
 * 走作业的编排路径是 `settleDeathsAfterTurn`；这里的每具尸体当场跑完。
 * 不给 `service` 时只宣布；任务留在待收尾，下一次带服务再补。
 */
export async function settleDeaths(
  db: Database,
  gameRef: string,
  options: CorpseTaskOptions = {},
): Promise<{ deaths: DeathReport[] }> {
  const game = await getGameMeta(db, gameRef);
  const declared = await declareDeathsAfterAction(db, game.id, null, options);
  await settleDeclaredDeaths(db, game.id, declared.deaths, options);

  const pending = await listCorpseTasks(db, game.id, {
    includeFinished: false,
    announcedOnly: true,
  });
  for (const task of pending) {
    await settleCorpseTask(
      db,
      game.id,
      { id: task.id, actorName: task.actorName, cause: task.cause },
      options,
    );
  }
  return { deaths: declared.deaths.map((entry) => entry.report) };
}
