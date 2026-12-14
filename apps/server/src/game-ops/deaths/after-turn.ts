import type { Database } from "../../db/pool";
import type { DeathReport } from "../../game/kernel/types";
import type { ChatCompletionService } from "../../llm/protocol";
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

/** 一次回合之后的死亡编排：登记并宣布，再当场收尾（要模型）或入队。 */
export type DeathSettleParams = Omit<DeathDeclareOptions, "openTasks"> &
  (
    | ({ dispatch: "inline"; service: ChatCompletionService } & CorpseTaskOptions)
    | { dispatch: "job" }
  );

export async function settleDeathsAfterTurn(
  db: Database,
  gameId: string,
  trigger: DeathDeclareTrigger,
  params: DeathSettleParams,
): Promise<DeathTurnResult> {
  const declared = await declareDeathsAfterAction(db, gameId, trigger, {
    ...(params.logger === undefined ? {} : { logger: params.logger }),
    ...(params.trace === undefined ? {} : { trace: params.trace }),
    openTasks: true,
  });

  if (params.dispatch === "inline") {
    await settleDeclaredDeaths(db, gameId, declared.deaths, params.service, params);
  } else {
    await tryEnqueueCorpseTasks(db, gameId, params.logger);
  }

  return {
    deaths: declared.deaths.map((entry) => entry.report),
    ...(declared.deathScanError === undefined ? {} : { deathScanError: declared.deathScanError }),
  };
}
