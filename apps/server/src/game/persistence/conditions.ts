import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { actorConditions } from "../../db/schema";
import { GameError } from "../errors";
import type { Executor } from "./rows";

/**
 * 情景条件（`actor_conditions`）的持久化原语。
 *
 * 条件是非穿戴的可见状态：活着时是空的，死亡时记姿态、表面与结构三句短事实。
 * 它与外观的关系是「输入 → 投影」：外观 key 里带当前条件的 key，所以条件不变，
 * 外观就不该重算。见 `docs/appearance.md`。
 *
 * 写法与 `appearances` 同构：append-only，旧行只写 `superseded_at`；
 * 每个 actor 同时只有一条当前行。
 */

/** 生命状态：条件行的主判定，也是外观 key 的一部分。 */
export type ConditionLife = "alive" | "dead";

export const CONDITION_LIVES = ["alive", "dead"] as const;

/**
 * 活着时的条件 key。
 *
 * 活人的条件是一个常量：没有记忆、没有死因，只有 `alive`。所以它不能带记忆游标，
 * 否则每写一条观察都会把外观 key 带跑——活人换装外观就再也不会命中。
 */
export const ALIVE_CONDITION_KEY = "alive";

/**
 * 生成条件那一刻的输入快照。
 *
 * `memoryCursor` 只用于诊断：条件推理是唯一还借记忆的一步，压缩会重置游标，
 * 因此同一具尸体不会在压缩后被误判成「输入没变」。
 */
export type ConditionInput = {
  /** 任务标签，取值由调用方定义（`death` / …）。 */
  task: string;
  /** 生成时角色的稳定形态；条件跟着身体走，但形态决定怎么写。 */
  form: string;
  /** 致死方式枚举；活着为 null。 */
  cause: string | null;
  /** 借来的记忆在生成时的位置：`messageCount:lastSequence`。 */
  memoryCursor: string;
  contentVersion: string;
  model: string | null;
};

export type ConditionWrite = {
  gameId: string;
  actorId: string;
  /** 输入哈希；同一 actor 内同 key 只留一行。 */
  key: string;
  life: ConditionLife;
  cause: string | null;
  posture: string | null;
  surface: string | null;
  structure: string | null;
  source: "seed" | "runtime" | "restore";
  input: ConditionInput;
  now: Date;
};

/**
 * 写一条当前条件，并把同一 actor 的旧当前行标记为已取代。
 *
 * 同 key 已经生效时不重复写：append-only 记的是「条件变过几次」，不是「调用过几次」。
 * 同 key 的历史行重新生效时只翻当前指针——一行一个 key，状态回游不复制历史。
 */
export async function recordConditions(executor: Executor, write: ConditionWrite): Promise<string> {
  const existing = await findByKey(executor, write.actorId, write.key);
  if (existing?.supersededAt === null) {
    return existing.id;
  }

  await executor
    .update(actorConditions)
    .set({ supersededAt: write.now })
    .where(and(eq(actorConditions.actorId, write.actorId), isNull(actorConditions.supersededAt)));

  if (existing) {
    await executor
      .update(actorConditions)
      .set({ supersededAt: null })
      .where(eq(actorConditions.id, existing.id));
    return existing.id;
  }

  const id = randomUUID();
  await executor.insert(actorConditions).values({
    id,
    gameId: write.gameId,
    actorId: write.actorId,
    key: write.key,
    life: write.life,
    cause: write.cause,
    posture: write.posture,
    surface: write.surface,
    structure: write.structure,
    source: write.source,
    input: write.input,
    createdAt: write.now,
  });
  return id;
}

/** 给定 actor 的当前条件行；缺行视为状态不一致。 */
export async function currentCondition(
  executor: Executor,
  actorId: string,
): Promise<typeof actorConditions.$inferSelect> {
  const [row] = await executor
    .select()
    .from(actorConditions)
    .where(and(eq(actorConditions.actorId, actorId), isNull(actorConditions.supersededAt)))
    .limit(1);
  if (!row) {
    throw new GameError("invalid_state", `actor 缺少当前条件: ${actorId}`);
  }
  return row;
}

/** 一次读回多个 actor 的当前条件，避免逐个查询；缺行的 actor 只是不出现在结果里。 */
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

async function findByKey(
  executor: Executor,
  actorId: string,
  key: string,
): Promise<typeof actorConditions.$inferSelect | undefined> {
  const [row] = await executor
    .select()
    .from(actorConditions)
    .where(and(eq(actorConditions.actorId, actorId), eq(actorConditions.key, key)))
    .limit(1);
  return row;
}
