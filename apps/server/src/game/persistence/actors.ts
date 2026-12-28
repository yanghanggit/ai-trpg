import type { Stats } from "@ai-trpg/engine/stats";
import { and, eq, isNull, type SQL } from "drizzle-orm";
import { actorSignatures, actors, stages } from "../../db/schema";
import { GameError } from "../errors";
import type { ActorRow, ActorWithStageRow, Executor } from "./rows";

/**
 * actor 的持久化原语（读与写）。
 *
 * 玩法层（`actions/`、`items/`、`combat/`、`stage`/`world` 回合、死亡与外观）只调用这里的
 * 具名函数，不出现表名、列名或 SQL：规则与存储格式解耦。
 * 命名约定：`load*` 是不带策略的读（找不到返回 `undefined`），`resolve*` 是「必须存在、
 * 必须唯一」的读（不满足抛 `GameError`），`list*` 是集合读，`set*` / `move*` / `mark*` 是写；
 * `find*` 留给 `actor-state/` 与 `stage-state/` 里对 `GameStateSlice` 的内存查找，避免两套东西同名。
 *
 * 完整性规则（存在 / 唯一）跟着表走：多个上层需要同一条裁决时放这里，只有玩法才需要的
 * 动作语义解析才放 `lookup.ts`。
 *
 * 所有函数都接受 `Executor`，在事务里传 `tx` 即可。
 */

function actorWithStageQuery(executor: Executor) {
  return executor
    .select({ actor: actors, stage: stages })
    .from(actors)
    .innerJoin(stages, eq(actors.stageId, stages.id))
    .innerJoin(
      actorSignatures,
      and(eq(actorSignatures.actorId, actors.id), isNull(actorSignatures.endedAt)),
    );
}

async function loadActorWithStageWhere(
  executor: Executor,
  worldId: string,
  condition: SQL,
): Promise<ActorWithStageRow | undefined> {
  const [row] = await actorWithStageQuery(executor)
    .where(and(eq(stages.worldId, worldId), condition))
    .limit(1);
  return row;
}

async function resolveActorWithStageWhere(
  executor: Executor,
  worldId: string,
  condition: SQL,
  messages: { missing: string; ambiguous: string },
): Promise<ActorWithStageRow> {
  const rows = await actorWithStageQuery(executor)
    .where(and(eq(stages.worldId, worldId), condition))
    .limit(2);
  const [row] = rows;
  if (!row) {
    throw new GameError("not_found", messages.missing);
  }
  if (rows.length > 1) {
    throw new GameError("invalid_action", messages.ambiguous);
  }
  return row;
}

/** 在本 world 内按 actor id 读 actor 及其舞台；找不到返回 undefined。 */
export async function loadActorWithStageById(
  executor: Executor,
  worldId: string,
  actorId: string,
): Promise<ActorWithStageRow | undefined> {
  return loadActorWithStageWhere(executor, worldId, eq(actors.id, actorId));
}

/** 在本 world 内按内容 key 读 actor 及其舞台。 */
export async function loadActorWithStageByKey(
  executor: Executor,
  worldId: string,
  actorKey: string,
): Promise<ActorWithStageRow | undefined> {
  return loadActorWithStageWhere(executor, worldId, eq(actors.key, actorKey));
}

/** 在本 world 内按 actor 实体序号读 actor 及其舞台。 */
export async function loadActorWithStageBySeq(
  executor: Executor,
  worldId: string,
  actorSeq: number,
): Promise<ActorWithStageRow | undefined> {
  return loadActorWithStageWhere(executor, worldId, eq(actors.seq, actorSeq));
}

/** 在本 world 内按当前签名序号读 actor 及其舞台。 */
export async function loadActorWithStageBySignatureSeq(
  executor: Executor,
  worldId: string,
  signatureSeq: number,
): Promise<ActorWithStageRow | undefined> {
  return loadActorWithStageWhere(executor, worldId, eq(actorSignatures.seq, signatureSeq));
}

/** 在本 world 内按当前名字读 actor 及其舞台。 */
export async function loadActorWithStageByName(
  executor: Executor,
  worldId: string,
  name: string,
): Promise<ActorWithStageRow | undefined> {
  return loadActorWithStageWhere(executor, worldId, eq(actors.name, name));
}

/** 在本 world 内按 actor id 定位 actor 及其舞台；必须存在且唯一。 */
export async function resolveActorByIdInWorld(
  executor: Executor,
  worldId: string,
  actorId: string,
): Promise<ActorWithStageRow> {
  return resolveActorWithStageWhere(executor, worldId, eq(actors.id, actorId), {
    missing: `actor 不存在: ${actorId}`,
    ambiguous: `actor id 不唯一: ${actorId}`,
  });
}

/** 在本 world 内按内容 key 定位 actor 及其舞台；必须存在且唯一。 */
export async function resolveActorByKeyInWorld(
  executor: Executor,
  worldId: string,
  actorKey: string,
): Promise<ActorWithStageRow> {
  return resolveActorWithStageWhere(executor, worldId, eq(actors.key, actorKey), {
    missing: `actor 不存在: ${actorKey}`,
    ambiguous: `actor key 不唯一: ${actorKey}`,
  });
}

/** 在本 world 内按 actor 实体序号定位；观察者目标用 `resolveActorBySignatureSeqInWorld`。 */
export async function resolveActorBySeqInWorld(
  executor: Executor,
  worldId: string,
  actorSeq: number,
): Promise<ActorWithStageRow> {
  return resolveActorWithStageWhere(executor, worldId, eq(actors.seq, actorSeq), {
    missing: `actor 不存在: ${actorSeq}`,
    ambiguous: `actor 序号不唯一: ${actorSeq}`,
  });
}

/** 在本 world 内按当前签名序号定位 actor 及其舞台。 */
export async function resolveActorBySignatureSeqInWorld(
  executor: Executor,
  worldId: string,
  signatureSeq: number,
): Promise<ActorWithStageRow> {
  return resolveActorWithStageWhere(executor, worldId, eq(actorSignatures.seq, signatureSeq), {
    missing: `actor 不存在（签名序号：${signatureSeq}）`,
    ambiguous: `actor 签名序号不唯一: ${signatureSeq}`,
  });
}

/**
 * 在本 world 内按真名定位 actor 及其舞台。
 *
 * 名字必须存在且唯一，不退回 id 或目标序号；控制面入口与「只认真名」的动作共用这一条。
 */
export async function resolveActorByNameInWorld(
  executor: Executor,
  worldId: string,
  name: string,
): Promise<ActorWithStageRow> {
  return resolveActorWithStageWhere(executor, worldId, eq(actors.name, name), {
    missing: `actor 不存在: ${name}`,
    ambiguous: `actor 名称不唯一: ${name}`,
  });
}

function actorInStageQuery(executor: Executor) {
  return executor
    .select({ actor: actors })
    .from(actors)
    .innerJoin(
      actorSignatures,
      and(eq(actorSignatures.actorId, actors.id), isNull(actorSignatures.endedAt)),
    );
}

async function loadActorInStageWhere(
  executor: Executor,
  stageId: string,
  condition: SQL,
): Promise<ActorRow | undefined> {
  const [row] = await actorInStageQuery(executor)
    .where(and(eq(actors.stageId, stageId), condition))
    .limit(1);
  return row?.actor;
}

/** 按 id 读同舞台角色；找不到说明目标已不在该舞台。 */
export async function loadActorInStageById(
  executor: Executor,
  stageId: string,
  actorId: string,
): Promise<ActorRow | undefined> {
  return loadActorInStageWhere(executor, stageId, eq(actors.id, actorId));
}

/** 按内容 key 读同舞台角色。 */
export async function loadActorInStageByKey(
  executor: Executor,
  stageId: string,
  actorKey: string,
): Promise<ActorRow | undefined> {
  return loadActorInStageWhere(executor, stageId, eq(actors.key, actorKey));
}

/** 按 actor 实体序号读同舞台角色。 */
export async function loadActorInStageBySeq(
  executor: Executor,
  stageId: string,
  actorSeq: number,
): Promise<ActorRow | undefined> {
  return loadActorInStageWhere(executor, stageId, eq(actors.seq, actorSeq));
}

/** 按当前签名序号读同舞台角色。 */
export async function loadActorInStageBySignatureSeq(
  executor: Executor,
  stageId: string,
  signatureSeq: number,
): Promise<ActorRow | undefined> {
  return loadActorInStageWhere(executor, stageId, eq(actorSignatures.seq, signatureSeq));
}

/** 按名字读同舞台角色。 */
export async function loadActorInStageByName(
  executor: Executor,
  stageId: string,
  name: string,
): Promise<ActorRow | undefined> {
  return loadActorInStageWhere(executor, stageId, eq(actors.name, name));
}

/** 读一个舞台里的全部 actor（含尸体）。 */
export async function listStageActors(executor: Executor, stageId: string): Promise<ActorRow[]> {
  return executor.select().from(actors).where(eq(actors.stageId, stageId));
}

/** 按 actor id 读角色行；找不到返回 undefined。 */
export async function loadActorById(
  executor: Executor,
  actorId: string,
): Promise<ActorRow | undefined> {
  const [row] = await executor.select().from(actors).where(eq(actors.id, actorId)).limit(1);
  return row;
}

/**
 * 锁住一个 actor 行，供需要读-改-写的回合后处理使用。
 *
 * 状态效果的 duration 递减与移除必须在同一把行锁里完成；调用方包在事务里，锁才有效。
 */
export async function loadActorForUpdate(
  executor: Executor,
  actorId: string,
): Promise<ActorRow | undefined> {
  const [row] = await executor
    .select()
    .from(actors)
    .where(eq(actors.id, actorId))
    .limit(1)
    .for("update");
  return row;
}

/** 覆盖 actor 身上的状态效果数组；时长递减与到期移除共用这条写。 */
export async function setActorStatusEffects(
  executor: Executor,
  actorId: string,
  statusEffects: ActorRow["statusEffects"],
  now: Date,
): Promise<void> {
  await executor
    .update(actors)
    .set({ statusEffects, updatedAt: now })
    .where(eq(actors.id, actorId));
}

/** 覆盖穿戴索引（槽位 → 道具序号）。 */
export async function setActorEquipment(
  executor: Executor,
  actorId: string,
  equipment: ActorRow["equipment"],
  now: Date,
): Promise<void> {
  await executor.update(actors).set({ equipment, updatedAt: now }).where(eq(actors.id, actorId));
}

/** 改变隐匿状态；显式 hide / reveal 与自动现身共用这一条写。 */
export async function setActorConcealed(
  executor: Executor,
  actorId: string,
  concealed: boolean,
  now: Date,
): Promise<void> {
  await executor.update(actors).set({ concealed, updatedAt: now }).where(eq(actors.id, actorId));
}

/** 改变 actor 所在舞台。 */
export async function moveActorToStage(
  executor: Executor,
  actorId: string,
  stageId: string,
  now: Date,
): Promise<void> {
  await executor.update(actors).set({ stageId, updatedAt: now }).where(eq(actors.id, actorId));
}

export type DamageOutcome =
  | { status: "applied"; row: ActorRow; remainingHp: number }
  | { status: "already-dead"; row: ActorRow }
  | { status: "missing" };

/**
 * 扣血：读-改-写必须在同一次带行锁的访问里完成。
 *
 * 调用方手里可能握着旧快照（默认效果与 affix 会连续结算同一个目标），所以这里不接收
 * 快照、只接收 actorId，`for update` 读当前 HP 再写，避免用旧值覆盖。
 * 返回写后的行与剩余 HP，调用方据此写消息，不需要再查一次。
 */
export type HealOutcome =
  | { status: "applied"; row: ActorRow; healedHp: number; remainingHp: number }
  | { status: "death-declared"; row: ActorRow }
  | { status: "missing" };

/**
 * 加血：与扣血对称，同一把行锁里读-改-写；`stats.maxHp` 由调用方按本局规则算好传入。
 *
 * 「能不能治」只认死亡宣布标记，不认 `hp`：`hp === 0` 且 `death_declared_at` 仍为
 * null 时还没宣布，治疗可以把人拉回来（`claimDeath` 的 CAS 带
 * `hp <= 0`，复活的角色不会被误宣布）。已宣布的死者拒绝治疗——复活是独立动作，
 * 不该被吸血之类的顺带效果带出来。
 */
export async function healActor(
  executor: Executor,
  actorId: string,
  healAmount: number,
  now: Date,
  stats: Stats,
): Promise<HealOutcome> {
  const [row] = await executor
    .select()
    .from(actors)
    .where(eq(actors.id, actorId))
    .limit(1)
    .for("update");
  if (!row) {
    return { status: "missing" };
  }
  if (row.deathDeclaredAt !== null) {
    return { status: "death-declared", row };
  }
  const remainingHp = Math.min(stats.maxHp, row.hp + Math.max(0, healAmount));
  await executor
    .update(actors)
    .set({ hp: remainingHp, updatedAt: now })
    .where(eq(actors.id, actorId));
  return { status: "applied", row, healedHp: remainingHp - row.hp, remainingHp };
}

export async function damageActor(
  executor: Executor,
  actorId: string,
  damageAmount: number,
  now: Date,
): Promise<DamageOutcome> {
  const [row] = await executor
    .select()
    .from(actors)
    .where(eq(actors.id, actorId))
    .limit(1)
    .for("update");
  if (!row) {
    return { status: "missing" };
  }
  if (row.hp <= 0) {
    return { status: "already-dead", row };
  }
  const remainingHp = Math.max(0, row.hp - damageAmount);
  await executor
    .update(actors)
    .set({ hp: remainingHp, updatedAt: now })
    .where(eq(actors.id, actorId));
  return { status: "applied", row, remainingHp };
}
