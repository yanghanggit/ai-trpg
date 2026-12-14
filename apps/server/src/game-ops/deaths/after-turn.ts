import type { Database } from "../../db/pool";
import type { DeathReport } from "../../game/kernel/types";
import {
  type DeathDeclareOptions,
  type DeathDeclareTrigger,
  declareDeathsAfterAction,
} from "./declare";
import { enqueueCorpseTasks } from "./jobs";
import { type CorpseTaskOptions, settleDeclaredDeaths } from "./task";

/** 收尾的调度方式：直接入口默认 inline，回合作业显式传 job。 */
export type DeathDispatch = "inline" | "job";

export type DeathTurnResult = {
  death?: DeathReport[];
  /** 扫死者名单没跑起来的原因；行动已落账。 */
  deathScanError?: string;
};

/**
 * 一次回合之后的死亡编排：登记并宣布，再按调度方式当场收尾或入队。
 *
 * 收尾要模型：既没有 `service` 又不入队时只宣布。
 */
export type DeathSettleOptions = Omit<DeathDeclareOptions, "openTasks"> &
  Partial<CorpseTaskOptions> & { dispatch: DeathDispatch };

export async function settleDeathsAfterTurn(
  db: Database,
  gameId: string,
  trigger: DeathDeclareTrigger,
  options: DeathSettleOptions,
): Promise<DeathTurnResult> {
  const { service } = options;
  const declared = await declareDeathsAfterAction(db, gameId, trigger, {
    ...options,
    openTasks: service !== undefined || options.dispatch === "job",
  });

  if (service !== undefined && options.dispatch === "inline") {
    await settleDeclaredDeaths(db, gameId, declared.deaths, { ...options, service });
  } else if (options.dispatch === "job") {
    await enqueueDeclaredDeaths(db, gameId, options);
  }

  return {
    death: declared.deaths.map((entry) => entry.report),
    ...(declared.deathScanError === undefined ? {} : { deathScanError: declared.deathScanError }),
  };
}

/**
 * 把已宣布、还没入队的收尾交给独立作业；入队失败不影响已经落账的回合。
 *
 * 扫的是任务表而不是本次结果：上次进程在「宣布成功、入队之前」断掉时，
 * 行还留着，这里补推。
 */
async function enqueueDeclaredDeaths(
  db: Database,
  gameId: string,
  options: Pick<DeathDeclareOptions, "logger">,
): Promise<void> {
  try {
    const jobs = await enqueueCorpseTasks(db, gameId);
    if (jobs.length > 0) {
      options.logger?.info("收尾作业已入队", { gameId, count: jobs.length });
    }
  } catch (error) {
    options.logger?.warn("收尾作业入队失败", error);
  }
}
