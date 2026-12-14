import type { Database } from "../../db/pool";
import type { DeathReport } from "../../game/kernel/types";
import {
  type DeathDeclareOptions,
  type DeathDeclareTrigger,
  declareDeathsAfterAction,
} from "./declare";
import { tryEnqueueCorpseTasks } from "./jobs";
import { type CorpseTaskOptions, settleDeclaredDeaths } from "./task";

/** 收尾的调度方式：直接入口默认 inline，回合作业显式传 job。 */
export type DeathDispatch = "inline" | "job";

export type DeathTurnResult = {
  deaths?: DeathReport[];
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
    await tryEnqueueCorpseTasks(db, gameId, options.logger);
  }

  return {
    deaths: declared.deaths.map((entry) => entry.report),
    ...(declared.deathScanError === undefined ? {} : { deathScanError: declared.deathScanError }),
  };
}
