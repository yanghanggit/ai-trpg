/**
 * 局内作业的门面：注册表、对外视图，以及按局查/撤作业。
 *
 * 具体作业各自在自己的文件里定义——回合在 `turn-jobs`，收尾、外观重推、本局回顾、
 * 探针、压缩各有自己的模块；这里只回答「这台服务会跑哪些作业」与「这一局的作业长什么样」。
 */

import type { Database } from "../db/pool";
import type { ProbeResult } from "../game/agents/probe/types";
import { getGameMeta, listGameRefsByIds } from "../game/persistence/games";
import { JobRegistry } from "../jobs/registry";
import { JobStore } from "../jobs/store";
import { ACTIVE_JOB_STATUSES, type JobProgress, type JobSnapshot } from "../jobs/types";
import { appearanceJobDefinition } from "./appearance-jobs";
import { corpseJobDefinition } from "./corpse-jobs";
import { type CompactReadout, compactJobDefinition, probeJobDefinition } from "./inspect-jobs";
import { planJobDefinitions } from "./plan-jobs";
import { recapJobDefinition } from "./recap-jobs";
import type { TurnServices } from "./services";
import { turnJobDefinitions } from "./turn-jobs";

/** 作业结果只放摘要：活状态与事件流由客户端重读，不塞进作业行。 */
export type JobResult = {
  ok: boolean;
  /** 回合结束时公共事件流里最大的序号；没有事件时为 0。 */
  messageCursor?: number;
  /** 这一回合实际落账的动作种类，供调用方核对。 */
  actions?: string[];
  /** 回合（含空回合）之后是否还需要补一个舞台回合；其他作业层不填。 */
  needsStage?: boolean;
  /** 需要舞台回合时推哪一处；省略为出处。 */
  stage?: { id: string; name: string };
  /**
   * 推理 loop 是否走到了终结工具。
   * 没走到时本回合暂存作废、按一次 wait 兜底——这一位留着让控制面能看见。
   */
  loopSuccess?: boolean;
  /**
   * 这一回合的台词被审核挡下了：`actions` 里已经没有它们，其余动作照常落账。
   *
   * 只有玩家回合会填。整个回合都是台词时作业直接失败（422/503），不走这里。
   */
  dialogueBlocked?: {
    reason: string;
    categories: string[];
    failureKind?: string;
    auditId?: string;
  };
  /** 计划作业关联的计划 id；只有 `plan.*` 填。 */
  planId?: string;
  /**
   * 落账成功，但落账之后的结算没做完：缺的是哪一段、为什么。
   *
   * 这些段不回滚、不重试，也不写公共事件流——补账走维护入口。带上它是为了让客户端
   * 与运维知道「这一回合成了，但世界还缺一角」，而不是只留一行日志。
   */
  incomplete?: {
    /** 外观重算没做成的原因。 */
    appearance?: string;
    /** 扫死者名单没跑起来的原因；这一步会重试，与收尾缺口不是一回事。 */
    deathScan?: string;
    /** 状态效果按时长结算没做成的原因（时长、DOT/HOT、到期移除）；不补跑。 */
    statusEffects?: string;
    /** 状态效果的推理端结算没做成的原因；不补跑。 */
    statusEffectSettlement?: string;
  };
  /** 本局回顾落在哪个文件（相对仓库根）；只有 `game.recap` 填。 */
  path?: string;
  /** 本局回顾跑了几次迭代；只有 `game.recap` 填。 */
  iterations?: number;
  /** 本局回顾读了几份记忆；只有 `game.recap` 填。 */
  memoriesRead?: number;
  /** 本局回顾读过事件流没有；只有 `game.recap` 填。 */
  eventsRead?: boolean;
  /** 探针的回答；只有 `game.probe` 填。 */
  probe?: ProbeResult;
  /** 记忆压缩的逐条读数；只有 `game.compact` 填。摘要留在记忆里。 */
  compacted?: CompactReadout[];
};

/** 落账之后的缺口：有才带，没有时结果里不出现这一格。 */
export function incompleteOf(output: {
  appearanceError?: string;
  deathScanError?: string;
  statusEffectsError?: string;
  statusEffectSettlementError?: string;
}): { incomplete?: NonNullable<JobResult["incomplete"]> } {
  const incomplete = {
    ...(output.appearanceError === undefined ? {} : { appearance: output.appearanceError }),
    ...(output.deathScanError === undefined ? {} : { deathScan: output.deathScanError }),
    ...(output.statusEffectsError === undefined
      ? {}
      : { statusEffects: output.statusEffectsError }),
    ...(output.statusEffectSettlementError === undefined
      ? {}
      : { statusEffectSettlement: output.statusEffectSettlementError }),
  };
  return Object.keys(incomplete).length === 0 ? {} : { incomplete };
}

export type GameJobDeps = {
  db: () => Database;
  /** 每个作业取一次：worker 常驻，服务实例由调用方持有。 */
  services: () => TurnServices;
};

/** 显式注册全部局内作业；worker 不认识未注册的 kind，直接标记失败。 */
export function createJobRegistry(deps: GameJobDeps): JobRegistry {
  const [agent, player, stage, empty, world] = turnJobDefinitions(deps);
  const [planCreate, planExecute] = planJobDefinitions(deps);
  return new JobRegistry()
    .register(agent)
    .register(player)
    .register(stage)
    .register(empty)
    .register(world)
    .register(corpseJobDefinition(deps))
    .register(appearanceJobDefinition(deps))
    .register(recapJobDefinition(deps))
    .register(probeJobDefinition(deps))
    .register(compactJobDefinition(deps))
    .register(planCreate)
    .register(planExecute);
}

/**
 * 一条作业的对外视图：状态、失败原因与结果摘要；不暴露 payload 与租约字段。
 *
 * 时间在这一层就转成 ISO 字符串，与其它投影（行动轮、事件流）同一口径：
 * 客户端拿到的 JSON 不该出现只在服务端成立的 `Date`。
 */
export type JobView = {
  jobId: string;
  kind: string;
  queue: string;
  status: JobSnapshot["status"];
  serializationKey: string | null;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  errorCode: string | null;
  /** 执行中的阶段：`planning` / `applying` / `finalizing`，没上报过为 null。 */
  progress: JobProgress | null;
  /** 是否已收到取消请求：执行中的作业会在下一个检查点停下。 */
  cancelRequested: boolean;
  runAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  result: JobResult | null;
};

/** 刚入队的作业还没有结果；形状统一成「带 result」的视图，客户端只认一种。 */
export function toJobView(snapshot: JobSnapshot): JobView {
  return {
    jobId: snapshot.jobId,
    kind: snapshot.kind,
    queue: snapshot.queue,
    status: snapshot.status,
    serializationKey: snapshot.serializationKey,
    attempts: snapshot.attempts,
    maxAttempts: snapshot.maxAttempts,
    error: snapshot.error,
    errorCode: snapshot.errorCode,
    progress: snapshot.progress,
    cancelRequested: snapshot.cancelRequested,
    runAt: snapshot.runAt.toISOString(),
    startedAt: snapshot.startedAt === null ? null : snapshot.startedAt.toISOString(),
    finishedAt: snapshot.finishedAt === null ? null : snapshot.finishedAt.toISOString(),
    createdAt: snapshot.createdAt.toISOString(),
    updatedAt: snapshot.updatedAt.toISOString(),
    result: null,
  };
}

/**
 * 列这一局的作业。
 *
 * 默认只列活跃的（`pending` / `running`）：客户端重载后要问的是「现在有没有回合在跑」，
 * 而不是翻历史。带 `updatedSince` 时改为「这一局自那个时刻之后变过的作业」，终态也在内——
 * 流式推送断线重连后就是靠它补上错过的终态。
 */
export type JobListOptions = {
  /** false 时连历史一起列；默认只列活跃的。 */
  activeOnly?: boolean;
  /** 只列更新时间晚于它的作业。 */
  updatedSince?: Date;
  limit?: number;
};

export async function listJobs(
  db: Database,
  gameRef: string,
  options: JobListOptions = {},
): Promise<JobView[]> {
  const game = await getGameMeta(db, gameRef);
  // 一次查询取全（含 result）：列表不该按 id 逐条补一遍；跨 kind 的合并交给 SQL。
  const records = await new JobStore(db).listRecords({
    gameId: game.id,
    ...(options.updatedSince === undefined && options.activeOnly !== false
      ? { statuses: ACTIVE_JOB_STATUSES }
      : {}),
    ...(options.updatedSince === undefined ? {} : { updatedSince: options.updatedSince }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    orderBy: "updatedAt",
  });
  return records.map((record) => ({
    ...toJobView(record),
    result: (record.result as JobResult | null) ?? null,
  }));
}

/**
 * 跨局看眼下有哪些作业在跑：运维的「作业总览」。
 *
 * 归属读 `game_id` 列，不再从 payload 反推；局已被删的行照旧出现，`game` 为 null。
 */
export type JobOverviewEntry = {
  /** 这一局；行还在但局已删时为 null（孤儿作业）。 */
  game: { id: string; slug: string; name: string } | null;
  job: JobView;
};

export async function listActiveJobsOp(
  db: Database,
  options: { limit?: number } = {},
): Promise<{ jobs: JobOverviewEntry[] }> {
  const records = await new JobStore(db).listRecords({
    statuses: ACTIVE_JOB_STATUSES,
    limit: options.limit ?? 100,
  });
  const gameIds = [
    ...new Set(
      records.map((record) => record.gameId).filter((gameId): gameId is string => gameId !== null),
    ),
  ];
  const refs = await listGameRefsByIds(db, gameIds);
  const byId = new Map(refs.map((ref) => [ref.id, ref]));
  return {
    jobs: records.map((record) => ({
      game: record.gameId === null ? null : (byId.get(record.gameId) ?? null),
      job: { ...toJobView(record), result: (record.result as JobResult | null) ?? null },
    })),
  };
}

export type CancelJobOutcome =
  | { ok: true; outcome: "canceled" | "requested"; job: JobView }
  | { ok: false; reason: "not_found" | "finished" };

/**
 * 取消一个回合：排队中的当场撤成 `canceled`；执行中的只置 `cancelRequested`，
 * 等 worker 在落账开始前停下。已经进写事务的会跑完，以 `succeeded` 收尾。
 */
export async function cancelJob(
  db: Database,
  gameRef: string,
  jobId: string,
): Promise<CancelJobOutcome> {
  const game = await getGameMeta(db, gameRef);
  const store = new JobStore(db);
  const record = await store.getRecord(jobId);
  if (record === null || record.gameId !== game.id) {
    return { ok: false, reason: "not_found" };
  }
  const requested = await store.requestCancel(jobId);
  if (requested === null) {
    return { ok: false, reason: "finished" };
  }
  return {
    ok: true,
    outcome: requested.outcome,
    job: { ...toJobView(requested.job), result: null },
  };
}

/** 按 id 读作业；只认属于这一局的那些，别局的 id 一律当不存在。 */
export async function readJob(
  db: Database,
  gameRef: string,
  jobId: string,
): Promise<JobView | null> {
  const game = await getGameMeta(db, gameRef);
  const record = await new JobStore(db).getRecord(jobId);
  if (record === null || record.gameId !== game.id) {
    return null;
  }
  return {
    ...toJobView(record),
    result: (record.result as JobResult | null) ?? null,
  };
}
