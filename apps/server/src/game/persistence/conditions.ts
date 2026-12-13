import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { actorConditions } from "../../db/schema";
import type { Executor } from "./rows";

/**
 * 情景条件（`actor_conditions`）的持久化原语。
 *
 * 条件是非穿戴的可见状态：一段文字，只由尸体收尾写下，外观与掉落都读它。见 `docs/appearance.md`。
 * 写法与 `appearances` 同构：append-only，旧行只写 `superseded_at`；
 * 每个 actor 同时只有一条当前行，活着的人一条都没有。
 */

/** 写入来源：收尾时推理，或从快照分叉时原样搬回。 */
export type ConditionSource = "runtime" | "restore";

export type ConditionWrite = {
  gameId: string;
  actorId: string;
  /** 那一段可见状态。 */
  text: string;
  source: ConditionSource;
  now: Date;
};

/**
 * 写一条当前条件，并把同一 actor 的旧当前行标记为已取代。
 * 文本与当前行逐字相同时不重复写：append-only 记的是条件变过几次，不是写过几次。
 */
export async function recordConditions(executor: Executor, write: ConditionWrite): Promise<string> {
  const [current] = await listCurrentConditions(executor, [write.actorId]);
  if (current?.text === write.text) {
    return current.id;
  }

  await executor
    .update(actorConditions)
    .set({ supersededAt: write.now })
    .where(and(eq(actorConditions.actorId, write.actorId), isNull(actorConditions.supersededAt)));

  const id = randomUUID();
  await executor.insert(actorConditions).values({
    id,
    gameId: write.gameId,
    actorId: write.actorId,
    text: write.text,
    source: write.source,
    createdAt: write.now,
  });
  return id;
}

/** 一次读回多个 actor 的当前条件，避免逐个查询；活着的人只是不出现在结果里。 */
export async function listCurrentConditions(
  executor: Executor,
  actorIds: readonly string[],
): Promise<(typeof actorConditions.$inferSelect)[]> {
  if (actorIds.length === 0) {
    return [];
  }
  return executor
    .select()
    .from(actorConditions)
    .where(
      and(inArray(actorConditions.actorId, [...actorIds]), isNull(actorConditions.supersededAt)),
    );
}
