import type { Database } from "../../db/pool";
import { type DeathReport, getGameMeta, listCorpseTasks } from "../../game";
import type { JobSnapshot } from "../../jobs";
import { type DeathDeclareOptions, declareDeathsAfterAction } from "./declare";
import { enqueueCorpseTasks } from "./jobs";
import { type CorpseTaskOptions, settleCorpseTask, settleDeclaredDeaths } from "./task";

/**
 * 直驱补跑：同步跑完本局所有该收尾的尸体——先宣布未宣布的死者，再收尾
 * 已经宣布但还挂着的（上次没配推理服务、作业失败）。
 *
 * 只给进程内直驱用；请求面走 `declareDeathsAndEnqueue`。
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
    await settleCorpseTask(db, game.id, task, options);
  }
  return { deaths: declared.deaths.map((entry) => entry.report) };
}

/** 请求面补跑：宣布未宣布的死者，把待收尾的入队——推理留给作业。 */
export async function declareDeathsAndEnqueue(
  db: Database,
  gameRef: string,
  options: DeathDeclareOptions = {},
): Promise<{ deaths: DeathReport[]; jobs: JobSnapshot[]; deathError?: string }> {
  const game = await getGameMeta(db, gameRef);
  const declared = await declareDeathsAfterAction(db, game.id, null, options);
  const jobs = await enqueueCorpseTasks(db, gameRef);
  return {
    deaths: declared.deaths.map((entry) => entry.report),
    jobs,
    ...(declared.deathError === undefined ? {} : { deathError: declared.deathError }),
  };
}
