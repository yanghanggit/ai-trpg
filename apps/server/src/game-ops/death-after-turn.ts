/**
 * 回合落账之后的死亡编排：登记并宣布，再把已宣布的尸体交给收尾分发。
 *
 * 调度判定只在这里：`job` 入队；`inline` 有推理服务当场收尾，没有就只宣布、不开任务行。
 */

import type { Database } from "../db/pool";
import type { DeathPlanBehavior } from "../game/agents/death-plan/turn";
import type { DeathReport } from "../game/kernel/death";
import type { JobSnapshot } from "../jobs/types";
import type { ChatCompletionService } from "../llm/protocol";
import type { Logger } from "../logging";
import type { TraceContext } from "../var-files/trace";
import { type CorpseDispatchParams, dispatchDeclaredCorpses } from "./corpse-dispatch";
import { enqueueCorpseTasks } from "./corpse-jobs";
import {
  type DeathDeclareOptions,
  type DeathDeclareResult,
  type DeathDeclareTrigger,
  declareDeaths,
  declareDeathsAfterAction,
} from "./death-declare";
import { type DeathDispatch, deathDispatchOf } from "./services";

export type DeathTurnResult = {
  deaths?: DeathReport[];
  /** 扫死者名单没跑起来的原因；行动已落账。 */
  deathScanError?: string;
};

/** 回合入口要带的东西：调度方式、推理服务（inline 需要）与收尾选项。 */
export type TurnDeathOptions = {
  deathDispatch?: DeathDispatch;
  inferenceService?: ChatCompletionService;
  drop?: DeathPlanBehavior | null;
  logger?: Logger;
  trace?: TraceContext;
};

export async function settleDeathsAfterTurn(
  db: Database,
  gameId: string,
  trigger: DeathDeclareTrigger,
  params: CorpseDispatchParams & { inferenceService?: ChatCompletionService },
): Promise<DeathTurnResult> {
  const declared = await declareDeathsAfterAction(db, gameId, trigger, {
    ...(params.logger === undefined ? {} : { logger: params.logger }),
    ...(params.trace === undefined ? {} : { trace: params.trace }),
    ...(params.inferenceService === undefined ? {} : { inferenceService: params.inferenceService }),
    openTasks: true,
  });
  await dispatchDeclaredCorpses(db, gameId, declared.deaths, params);
  return toDeathTurnResult(declared);
}

/** 请求面补跑：宣布未宣布的死者，把待收尾的入队——推理留给作业。 */
export async function declareDeathsAndEnqueue(
  db: Database,
  gameRef: string,
  options: DeathDeclareOptions = {},
): Promise<{ deaths: DeathReport[]; jobs: JobSnapshot[]; deathScanError?: string }> {
  const declared = await declareDeaths(db, gameRef, options);
  const jobs = await enqueueCorpseTasks(db, gameRef);
  return { ...declared, jobs };
}

/**
 * 回合级入口：登记宣布，再按调度方式当场收尾、入队，或只宣布。
 *
 * `inline` 没有推理服务时退化成只宣布：不掉任务行，也不假装收尾过。
 */
export async function settleTurnDeaths(
  db: Database,
  gameId: string,
  trigger: DeathDeclareTrigger,
  options: TurnDeathOptions = {},
): Promise<DeathTurnResult> {
  const base = {
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.trace === undefined ? {} : { trace: options.trace }),
    ...(options.inferenceService === undefined
      ? {}
      : { inferenceService: options.inferenceService }),
  };
  if (deathDispatchOf(options) === "job") {
    return settleDeathsAfterTurn(db, gameId, trigger, { dispatch: "job", ...base });
  }
  if (options.inferenceService === undefined) {
    const declared = await declareDeathsAfterAction(db, gameId, trigger, {
      ...base,
      openTasks: false,
    });
    return toDeathTurnResult(declared);
  }
  return settleDeathsAfterTurn(db, gameId, trigger, {
    dispatch: "inline",
    service: options.inferenceService,
    ...base,
    ...(options.drop === undefined ? {} : { drop: options.drop }),
  });
}

function toDeathTurnResult(declared: DeathDeclareResult): DeathTurnResult {
  return {
    deaths: declared.deaths.map((entry) => entry.report),
    ...(declared.deathScanError === undefined ? {} : { deathScanError: declared.deathScanError }),
  };
}
