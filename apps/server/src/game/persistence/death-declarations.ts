import { and, eq, gt, inArray, isNull, lte, not } from "drizzle-orm";
import { actorConditions, actors, stages, worlds } from "../../db/schema";
import { restoreDroppedItemsToActor } from "./items";
import type { Executor } from "./rows";

/**
 * 死亡相关的读写。
 *
 * 死亡不是状态字段，而是 `hp === 0`；`death_declared_at` 只是「这次死亡已经宣布过了吗」
 * 的处理标记。这些谓词属于领域规则，集中在这里，死亡阶段只负责编排。
 */

/** 本局所有舞台 id：待宣布名单与复活标记清理都只在局内生效。 */
async function listStageIdsOfGame(executor: Executor, gameId: string): Promise<string[]> {
  const worldRows = await executor
    .select({ id: worlds.id })
    .from(worlds)
    .where(eq(worlds.gameId, gameId));
  if (worldRows.length === 0) {
    return [];
  }
  const rows = await executor
    .select({ id: stages.id })
    .from(stages)
    .where(
      inArray(
        stages.worldId,
        worldRows.map((row) => row.id),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * hp 回正后的复活对账：清旧死亡宣布标记、把掉落道具全部并回随身道具，等下次死亡重新宣布。
 * 返回 actor，供调用方作废待收尾任务。
 */
export async function reconcileRevivedActors(
  executor: Executor,
  gameId: string,
): Promise<string[]> {
  const stageIds = await listStageIdsOfGame(executor, gameId);
  if (stageIds.length === 0) {
    return [];
  }
  const rows = await executor
    .update(actors)
    .set({ deathDeclaredAt: null })
    .where(
      and(inArray(actors.stageId, stageIds), gt(actors.hp, 0), not(isNull(actors.deathDeclaredAt))),
    )
    .returning({ id: actors.id });
  const revived = rows.map((row) => row.id);
  if (revived.length === 0) {
    return revived;
  }
  // 复活后条件行不再是当前行：活着的人没有情景条件。
  await executor
    .update(actorConditions)
    .set({ supersededAt: new Date() })
    .where(and(inArray(actorConditions.actorId, revived), isNull(actorConditions.supersededAt)));
  for (const actorId of revived) {
    await restoreDroppedItemsToActor(executor, actorId);
  }
  return revived;
}

/** 一份待宣布的死亡（hp 归零且还没有宣布过的 actor）：宣布与它之后的子阶段只需要这几个字段。 */
export type PendingDeath = {
  id: string;
  name: string;
  stageId: string;
};

/** 本局里 hp 归零、且还没宣布过死亡的 actor。 */
export async function listDeathsToSettle(
  executor: Executor,
  gameId: string,
): Promise<PendingDeath[]> {
  return executor
    .select({
      id: actors.id,
      name: actors.name,
      stageId: actors.stageId,
    })
    .from(actors)
    .innerJoin(stages, eq(actors.stageId, stages.id))
    .innerJoin(worlds, eq(stages.worldId, worlds.id))
    .where(and(eq(worlds.gameId, gameId), lte(actors.hp, 0), isNull(actors.deathDeclaredAt)));
}

/**
 * 认领一次死亡：把标记从未置位改成已置位的调用者才有资格宣布。
 *
 * 条件带 `hp <= 0`，所以这是针对整个死亡谓词的 compare-and-set：并发只有一个赢家，
 * 刚被复活的死者也不会被误宣布。
 */
export async function claimDeath(executor: Executor, actorId: string, now: Date): Promise<boolean> {
  const claimed = await executor
    .update(actors)
    .set({ deathDeclaredAt: now, updatedAt: now })
    .where(and(eq(actors.id, actorId), lte(actors.hp, 0), isNull(actors.deathDeclaredAt)))
    .returning({ id: actors.id });
  return claimed.length > 0;
}
