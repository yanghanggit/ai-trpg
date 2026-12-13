import type { Database } from "../../../db/pool";
import type { DeathSettlement, DeathTaskState } from "../../kernel/types";
import {
  type DeathTaskDraft,
  deathTaskState,
  ensureDeathTask,
  findActiveDeathTask,
  markDeathTaskDeclared,
} from "../../persistence/death-tasks";
import type { PendingDeath } from "../../persistence/deaths";
import { type DeathSettlementOptions, declareDeathSafely } from "./settle";

/**
 * 登记一具尸体并宣布：`death_tasks` 落一行，认领成功后置为 `declared`。
 *
 * 认领输给别人时回读它现在的状态，不拿插入前的 `pending` 当结论。
 */
export async function declareIntoTask(
  db: Database,
  gameId: string,
  actor: PendingDeath,
  draft: DeathTaskDraft,
  options: DeathSettlementOptions = {},
): Promise<{ task: DeathTaskState; settlement: DeathSettlement }> {
  let task = await ensureDeathTask(db, draft);
  const declared = await declareDeathSafely(db, gameId, actor, options);
  if (declared.declared) {
    task = (await markDeathTaskDeclared(db, task.id)) ?? task;
  } else {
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
  return { task: deathTaskState(task), settlement };
}
