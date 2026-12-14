import type { Database } from "../../db/pool";
import { type DeathReport, getGameMeta, listCorpseTasks } from "../../game";
import type { JobSnapshot } from "../../jobs";
import type { ChatCompletionService } from "../../llm/protocol";
import { type DeathDeclareOptions, declareDeathsAfterAction } from "./declare";
import { enqueueCorpseTasks } from "./jobs";
import { type CorpseTaskOptions, settleCorpseTask, settleDeclaredDeaths } from "./task";

/** 补跑：`service` 可选——没有模型就只能宣布，收尾与任务行都推不动。 */
export type SettleDeathsOptions = Omit<CorpseTaskOptions, "service"> & {
  service?: ChatCompletionService;
};

/**
 * 直驱补跑：同步跑完本局该收尾的尸体——先宣布未宣布的死者，再收尾已经宣布还挂着的
 * （上次进程断在收尾之前）。
 *
 * 只给进程内直驱用；请求面走 `declareDeathsAndEnqueue`。
 */
export async function settleDeaths(
  db: Database,
  gameRef: string,
  options: SettleDeathsOptions = {},
): Promise<{ deaths: DeathReport[]; repaired: string[] }> {
  const { service } = options;
  const game = await getGameMeta(db, gameRef);
  const declared = await declareDeathsAfterAction(db, game.id, null, {
    ...options,
    openTasks: service !== undefined,
  });

  // 以前宣布、还挂着的尸体也一并收尾；没有报告可写，产物进 `repaired`。
  const repaired: string[] = [];
  if (service === undefined) {
    return { deaths: declared.deaths.map((entry) => entry.report), repaired };
  }
  await settleDeclaredDeaths(db, game.id, declared.deaths, { ...options, service });
  const pending = await listCorpseTasks(db, game.id, {
    includeFinished: false,
    announcedOnly: true,
  });
  for (const task of pending) {
    const settled = await settleCorpseTask(db, game.id, task, { ...options, service });
    if (settled.settlement !== undefined) {
      repaired.push(task.actorName);
    }
  }
  return { deaths: declared.deaths.map((entry) => entry.report), repaired };
}

/** 请求面补跑：宣布未宣布的死者，把待收尾的入队——推理留给作业。 */
export async function declareDeathsAndEnqueue(
  db: Database,
  gameRef: string,
  options: DeathDeclareOptions = {},
): Promise<{ deaths: DeathReport[]; jobs: JobSnapshot[]; deathScanError?: string }> {
  const game = await getGameMeta(db, gameRef);
  const declared = await declareDeathsAfterAction(db, game.id, null, options);
  const jobs = await enqueueCorpseTasks(db, gameRef);
  return {
    deaths: declared.deaths.map((entry) => entry.report),
    jobs,
    ...(declared.deathScanError === undefined ? {} : { deathScanError: declared.deathScanError }),
  };
}
