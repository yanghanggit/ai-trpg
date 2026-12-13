import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../debug/trace";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { describeError } from "../../errors";
import type { DeathReport, DeathTaskState } from "../../kernel/types";
import { markDeathTaskFinished } from "../../persistence/death-tasks";
import { type DropBehavior, type DropOptions, dropCorpseMaterials } from "../drop";
import { settleCorpse } from "./settle";

/**
 * 一具尸体收尾之后的后续：`settleCorpse`（条件 + 外观）与掉落。
 *
 * 掉落是独立行为（`agents/drop`），只读收尾写下的条件；换实现或关掉只换 `drop` 依赖。
 */

/** 收尾一具已宣布的尸体；不给 `service` 就只结束任务行。 */
export type SettleDeclaredOptions = {
  service?: ChatCompletionService;
  /** 致死方式；脱离行动顺位的死亡为 null。 */
  cause: string | null;
  logger?: Logger;
  trace?: TraceContext;
  /** 不给就用 `dropCorpseMaterials`；`null` 关掉掉落。 */
  drop?: DropBehavior | null;
};

/** 收尾尸体要推理：`service` 必给。 */
export type DeathWorkOptions = SettleDeclaredOptions & { service: ChatCompletionService };

export type DeathWorkResult = {
  conditionsFailure?: string;
  appearanceFailure?: string;
  dropped: string[];
  dropFailure?: string;
};

export async function finishCorpse(
  db: Database,
  gameId: string,
  actorName: string,
  options: DeathWorkOptions,
): Promise<DeathWorkResult> {
  const { service, cause, logger, trace } = options;
  const corpse = await settleCorpse(db, gameId, actorName, {
    service,
    cause,
    ...(logger ? { logger } : {}),
    ...(trace ? { trace } : {}),
  });
  const result: DeathWorkResult = { dropped: [], ...corpse };
  const drop = options.drop === undefined ? dropCorpseMaterials : options.drop;
  if (drop === null) {
    return result;
  }
  try {
    const outcome = await drop(db, gameId, actorName, dropOptionsOf(options));
    result.dropped = outcome.dropped;
    if (!outcome.ok) {
      result.dropFailure = outcome.reason ?? "未生成掉落";
      await reportDropFailure(actorName, result.dropFailure, options);
    } else {
      await traceEvent(trace, {
        event: "phase",
        name: "drop",
        status: "ok",
        actorName,
        detail: { items: outcome.dropped },
      });
    }
  } catch (error) {
    result.dropFailure = describeError(error);
    await reportDropFailure(actorName, result.dropFailure, options, error);
  }
  return result;
}

/** 推完一具已宣布的尸体的收尾，并把结果写进任务行终态。 */
export async function settleDeclaredDeath(
  db: Database,
  gameId: string,
  task: { id: string; actorName: string },
  options: SettleDeclaredOptions,
): Promise<DeathWorkResult | undefined> {
  const work =
    options.service === undefined
      ? undefined
      : await finishCorpse(db, gameId, task.actorName, {
          ...options,
          service: options.service,
        });
  await markDeathTaskFinished(db, task.id, {
    error: work === undefined ? null : deathFailureText(work),
  });
  return work;
}

/** 一次宣布的结果：收尾由调用方决定同步跑还是交给作业。 */
export type DeclaredDeath = {
  report: DeathReport;
  task: DeathTaskState;
  cause: string | null;
};

/** 同步跑完一批已宣布的收尾；没宣布成功的跳过。`cause` 逐具取自各自的登记。 */
export async function finishDeclaredDeaths(
  db: Database,
  gameId: string,
  deaths: readonly DeclaredDeath[],
  options: Omit<SettleDeclaredOptions, "cause">,
): Promise<void> {
  for (const { report, task, cause } of deaths) {
    if (!report.declaration.declared) {
      continue;
    }
    const work = await settleDeclaredDeath(db, gameId, task, { ...options, cause });
    if (work !== undefined) {
      applyDeathWork(report, work);
    }
  }
}

/** 把一次收尾的产物写进报告的收尾段：材料与三段失败。 */
export function applyDeathWork(report: DeathReport, work: DeathWorkResult): void {
  report.settlement = {
    dropped: work.dropped,
    ...(work.conditionsFailure === undefined ? {} : { conditionsFailure: work.conditionsFailure }),
    ...(work.appearanceFailure === undefined ? {} : { appearanceFailure: work.appearanceFailure }),
    ...(work.dropFailure === undefined ? {} : { dropFailure: work.dropFailure }),
  };
}

/** 三段失败的统一写法；没有失败时返回 null。 */
export function deathFailureText(failures: {
  conditionsFailure?: string;
  appearanceFailure?: string;
  dropFailure?: string;
}): string | null {
  const reasons = [
    failures.conditionsFailure,
    failures.appearanceFailure,
    failures.dropFailure,
  ].filter((reason): reason is string => reason !== undefined);
  return reasons.length === 0 ? null : reasons.join("；");
}

function dropOptionsOf(options: DeathWorkOptions): DropOptions {
  return {
    service: options.service,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  };
}

async function reportDropFailure(
  actorName: string,
  reason: string,
  options: DeathWorkOptions,
  cause?: unknown,
): Promise<void> {
  options.logger?.warn(`尸体掉落失败: ${actorName}（${reason}）`, cause);
  await traceEvent(options.trace, {
    event: "phase",
    name: "drop",
    status: "failed",
    actorName,
    detail: { reason },
  });
}
