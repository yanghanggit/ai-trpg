import type { Database } from "../../db/pool";
import { type TraceContext, traceEvent } from "../../debug/trace";
import {
  type DropBehavior,
  type DropOptions,
  describeError,
  dropCorpseMaterials,
  markDeathTaskFinished,
  settleCorpse,
} from "../../game";
import type { ChatCompletionService } from "../../llm/protocol";
import type { Logger } from "../../logging";
import { applyDeathWork, type DeathWork, type DeclaredDeath, deathFailureText } from "./report";

/** 收尾一具尸体的依赖：条件与尸体外观要推理，掉落可换实现或关掉。 */
export type CorpseTaskOptions = {
  /** 收尾要推理；不给就只结束任务行。 */
  service?: ChatCompletionService;
  logger?: Logger;
  trace?: TraceContext;
  /** 掉落实现；不给用 `dropCorpseMaterials`，`null` 关掉。 */
  drop?: DropBehavior | null;
};

/** 一具待收尾的尸体：收尾只读任务行里的这三样。 */
export type CorpseTask = {
  id: string;
  actorName: string;
  cause: string | null;
};

/** 一次收尾的产物：材料与三段缺口；`work` 不出现表示没有跑推理。 */
export type SettledCorpse = {
  work?: DeathWork;
  /** 任务行的终态原因；没有失败时为 null。 */
  error: string | null;
};

/** 推进一具待收尾的尸体的收尾：尸体（条件 + 外观）→ 掉落 → 结束任务行。 */
export async function settleCorpseTask(
  db: Database,
  gameId: string,
  task: CorpseTask,
  options: CorpseTaskOptions = {},
): Promise<SettledCorpse> {
  const work =
    options.service === undefined
      ? undefined
      : await runCorpseWork(db, gameId, task.actorName, task.cause, {
          ...options,
          service: options.service,
        });
  const error = work === undefined ? null : deathFailureText(work);
  await markDeathTaskFinished(db, task.id, { error });
  return { ...(work === undefined ? {} : { work }), error };
}

/** 同步跑完一批刚宣布的收尾，并把产物写进报告；没宣布成功的跳过。 */
export async function settleDeclaredDeaths(
  db: Database,
  gameId: string,
  deaths: readonly DeclaredDeath[],
  options: CorpseTaskOptions = {},
): Promise<void> {
  for (const { report, task, cause } of deaths) {
    if (!report.declaration.declared) {
      continue;
    }
    const settled = await settleCorpseTask(
      db,
      gameId,
      { id: task.id, actorName: report.actorName, cause },
      options,
    );
    if (settled.work !== undefined) {
      applyDeathWork(report, settled.work);
    }
  }
}

/** 收尾三段：情景条件、尸体外观、掉落。失败只留原因，不抛也不回滚。 */
async function runCorpseWork(
  db: Database,
  gameId: string,
  actorName: string,
  cause: string | null,
  options: CorpseTaskOptions & { service: ChatCompletionService },
): Promise<DeathWork> {
  const work: DeathWork = { dropped: [] };
  const subPhase = {
    service: options.service,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  };

  try {
    const corpse = await settleCorpse(db, gameId, actorName, { ...subPhase, cause });
    if (corpse.conditionFailure !== undefined) {
      work.conditionFailure = corpse.conditionFailure;
      options.logger?.warn(`情景条件失败: ${actorName}（${corpse.conditionFailure}）`);
    }
    await reportPhase(options.trace, "condition", actorName, corpse.conditionFailure);
    if (corpse.appearanceFailure !== undefined) {
      work.corpseAppearanceFailure = corpse.appearanceFailure;
      options.logger?.warn(`尸体外观失败: ${actorName}（${corpse.appearanceFailure}）`);
    }
    await reportPhase(options.trace, "appearance", actorName, corpse.appearanceFailure);
  } catch (error) {
    work.corpseAppearanceFailure = describeError(error);
    options.logger?.warn(`尸体收尾失败: ${actorName}（${work.corpseAppearanceFailure}）`, error);
    await reportPhase(options.trace, "appearance", actorName, work.corpseAppearanceFailure);
  }

  const drop = options.drop === undefined ? dropCorpseMaterials : options.drop;
  if (drop === null) {
    return work;
  }
  try {
    const outcome = await drop(db, gameId, actorName, dropOptionsOf(subPhase));
    work.dropped = outcome.dropped;
    const failure = outcome.ok ? undefined : (outcome.reason ?? "未生成掉落");
    if (failure !== undefined) {
      work.dropFailure = failure;
      options.logger?.warn(`尸体掉落失败: ${actorName}（${failure}）`);
    }
    await reportPhase(options.trace, "drop", actorName, failure, { items: outcome.dropped });
  } catch (error) {
    work.dropFailure = describeError(error);
    options.logger?.warn(`尸体掉落失败: ${actorName}（${work.dropFailure}）`, error);
    await reportPhase(options.trace, "drop", actorName, work.dropFailure);
  }
  return work;
}

/** 子阶段结果进轨迹：`ok` 只代表确实落了账。 */
async function reportPhase(
  trace: TraceContext | undefined,
  name: string,
  actorName: string,
  failure: string | undefined,
  detail?: Record<string, unknown>,
): Promise<void> {
  await traceEvent(trace, {
    event: "phase",
    name,
    status: failure === undefined ? "ok" : "failed",
    actorName,
    ...(failure === undefined ? {} : { detail: { reason: failure } }),
    ...(failure === undefined && detail !== undefined ? { detail } : {}),
  });
}

function dropOptionsOf(options: {
  service: ChatCompletionService;
  logger?: Logger;
  trace?: TraceContext;
}): DropOptions {
  return {
    service: options.service,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  };
}
