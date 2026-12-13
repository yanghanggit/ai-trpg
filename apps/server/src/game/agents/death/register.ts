import type { Database } from "../../../db/pool";
import { readActionOrder } from "../../action-order";
import type { DeathTaskDraft } from "../../persistence/death-tasks";
import type { PendingDeath } from "../../persistence/deaths";
import type { DeclaredDeath } from "./finish";
import { type DeathDeclareOptions, prepareDeathsToSettle } from "./settle";
import { declareIntoTask } from "./task";

/**
 * 一次行动之后的死亡登记：扫描 hp 归零且未宣布的死者，在 `death_tasks` 里记下触发者与动作顺序，
 * 再同步宣布（无 LLM）。收尾不在这里——调用方决定同步跑（`finishDeclaredDeaths`）还是交给作业。
 *
 * 死亡任务不是 actor 回合：不写 `turnsTaken`，不改变 `roundComplete`。
 */

export type DeathActionTrigger = {
  actorId: string;
  actorName: string;
  /** 本回合被击杀的目标，带动作顺序与致死动作种类；没有直接击杀目标的死亡也可以为空。 */
  killed: readonly { actorId: string; stageId: string; actionIndex: number; kind: string }[];
};

export type DeathDeclareResult = {
  deaths: DeclaredDeath[];
  deathError?: string;
};

export async function declareDeathsForAction(
  db: Database,
  gameId: string,
  options: DeathDeclareOptions & { trigger: DeathActionTrigger },
): Promise<DeathDeclareResult> {
  const { trigger } = options;
  const deaths: DeclaredDeath[] = [];
  let deathError: string | undefined;

  let pending: PendingDeath[];
  try {
    pending = await prepareDeathsToSettle(db, gameId);
  } catch (error) {
    deathError = error instanceof Error ? error.message : String(error);
    options.logger?.warn("死亡收尾准备失败，下次调用会重试", error);
    return { deaths: [], deathError };
  }
  if (pending.length === 0) {
    return { deaths: [] };
  }

  // 触发它的那条顺位在宣布之前读：之后世界版本/时刻可能变化，但任务属于当时那一条。
  const order = await readActionOrder(db, gameId);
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
      triggerActionIndex: actionIndex.get(actor.id) ?? null,
      cause: causeByActor.get(actor.id) ?? null,
    };
    const opened = await declareIntoTask(db, gameId, actor, draft, options);
    deaths.push({ report: opened.report, task: opened.task, cause: draft.cause ?? null });
  }

  return { deaths, ...(deathError ? { deathError } : {}) };
}
