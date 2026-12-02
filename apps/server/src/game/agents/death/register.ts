import type { Database } from "../../../db/pool";
import { readActionOrder, readActionOrderRound } from "../../action-order";
import type { DeathSettlement, DeathTaskState } from "../../kernel/types";
import {
  type DeathTaskDraft,
  deathTaskState,
  ensureDeathTask,
  findActiveDeathTask,
  markDeathTaskDeclared,
  markDeathTaskFinished,
} from "../../persistence/death-tasks";
import type { PendingDeath } from "../../persistence/deaths";
import {
  type DeathSettlementOptions,
  deathTaskError,
  declareDeathSafely,
  scanDeathsToSettle,
  settleDeathArtifacts,
} from "./settle";

/**
 * 一次行动之后的死亡登记与调度。
 *
 * 顺序固定：
 * 1. 扫描 hp 归零且未宣布的死者；
 * 2. 在 `death_tasks` 里登记触发者、触发轮与动作顺序；
 * 3. 同步宣布（无 LLM）；
 * 4. inline 模式直接跑尸体外观/掉落；job 模式留给上层入队。
 *
 * 死亡任务不是 actor 回合：不写 `turnsTaken`，不改变 `roundComplete`。
 * 它只让编排/控制台能把死亡事件挂到触发它的 actor 后面。
 */

export type DeathActionTrigger = {
  actorId: string;
  actorName: string;
  /** 本回合被击杀的目标，带动作顺序与致死动作种类；没有直接击杀目标的死亡也可以为空。 */
  killed: readonly { actorId: string; stageId: string; actionIndex: number; kind: string }[];
};

export type DeathBatchOptions = DeathSettlementOptions & {
  trigger: DeathActionTrigger;
  dispatch: "inline" | "job";
};

export type DeathBatchResult = {
  death: DeathSettlement[];
  deathTasks: DeathTaskState[];
  deathError?: string;
};

export async function settleDeathsForAction(
  db: Database,
  gameId: string,
  options: DeathBatchOptions,
): Promise<DeathBatchResult> {
  const { trigger, dispatch } = options;
  const settlements: DeathSettlement[] = [];
  const tasks: DeathTaskState[] = [];
  let deathError: string | undefined;

  let pending: PendingDeath[];
  try {
    pending = await scanDeathsToSettle(db, gameId);
  } catch (error) {
    deathError = error instanceof Error ? error.message : String(error);
    options.logger?.warn("死亡收尾扫描失败，下次调用会重试", error);
    return { death: [], deathTasks: [], deathError };
  }
  if (pending.length === 0) {
    return { death: [], deathTasks: [] };
  }

  // 触发轮在宣布之前读：之后世界版本/时刻可能变化，但这条任务属于当时那一轮。
  const order = await readActionOrder(db, gameId);
  const round = order === null ? null : await readActionOrderRound(db, order.id);
  const actionIndex = new Map(trigger.killed.map((item) => [item.actorId, item.actionIndex]));
  const causeByActor = new Map(trigger.killed.map((item) => [item.actorId, item.kind]));

  for (const actor of pending) {
    const draft: DeathTaskDraft = {
      gameId,
      actorId: actor.id,
      actorName: actor.name,
      stageId: actor.stageId,
      triggerActorId: trigger.actorId,
      triggerActorName: trigger.actorName,
      triggerOrderId: order?.id ?? null,
      triggerRound: round?.index ?? null,
      triggerActionIndex: actionIndex.get(actor.id) ?? null,
      cause: causeByActor.get(actor.id) ?? null,
    };
    let task = await ensureDeathTask(db, draft);
    const declared = await declareDeathSafely(db, gameId, actor, options);
    if (declared.declared) {
      task = (await markDeathTaskDeclared(db, task.id)) ?? task;
    } else {
      // 认领输给了另一条路径：回读它现在的状态，别拿插入前的 pending 当结论。
      task = (await findActiveDeathTask(db, gameId, actor.id)) ?? task;
    }

    const settlement: DeathSettlement = {
      actorName: actor.name,
      declared: declared.declared,
      dropped: [],
    };
    if (declared.failure !== undefined) {
      settlement.failure = declared.failure;
    }

    if (dispatch === "inline" && declared.declared) {
      const artifacts = await settleDeathArtifacts(db, gameId, actor, {
        ...options,
        cause: causeByActor.get(actor.id) ?? null,
      });
      settlement.dropped = artifacts.dropped;
      if (artifacts.conditionsFailure !== undefined) {
        settlement.conditionsFailure = artifacts.conditionsFailure;
      }
      if (artifacts.appearanceFailure !== undefined) {
        settlement.appearanceFailure = artifacts.appearanceFailure;
      }
      if (artifacts.dropFailure !== undefined) {
        settlement.dropFailure = artifacts.dropFailure;
      }
      const error = deathTaskError(settlement);
      task = (await markDeathTaskFinished(db, task.id, { error })) ?? task;
    }

    settlements.push(settlement);
    tasks.push(deathTaskState(task));
  }

  return { death: settlements, deathTasks: tasks, ...(deathError ? { deathError } : {}) };
}
