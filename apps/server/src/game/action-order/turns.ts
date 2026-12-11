import type { Database } from "../../db/pool";
import {
  appendActionOrderTurn,
  findActiveActionOrder,
  markActionOrderCompleted,
  readActorForLedger,
} from "../persistence/action-orders";
import { advanceGameClock, readGameClock } from "../persistence/games";
import type { Executor } from "../persistence/rows";
import { slotsOf } from "./snapshot";

/**
 * 账的唯一写口：顺位不存进度，每落账一个回合就往账上追一行。
 *
 * 全部静默：没有进行中的顺位、或这人不在快照上（开顺位之后才加入世界），都只是
 * 「没记上」，不能反过来影响回合本身。账是记录，不是回合的前置条件。
 */

/**
 * 记一个角色回合：这个人走过了（有行动落账，或调用方明示空回合）。
 *
 * **有行动的回合在落账的同一次提交里调它**（`settleActorPlan`），所以「世界变了」与
 * 「这一格勾掉了」不会只成立一半；空回合则由 `recordPassTurn` 自己开一次提交。
 *
 * 快照不可变，所以不在快照上的人不记——账上每一条角色行都应当能对上快照里的一个槽位，
 * 否则「谁还没走过」的折法会被一条永远对不上的行污染。
 */
export async function recordActorTurn(
  executor: Executor,
  gameId: string,
  actorId: string,
  options: {
    kind?: "actor" | "pass";
    /**
     * 动手时所在的舞台。move 在回合里当场落账，落账后再读就是「到达地」了，
     * 而这一行记的是「事发地」——舞台回合推的也是同一处，两者才对得上。
     */
    stage?: { id: string; name: string };
  } = {},
): Promise<boolean> {
  const order = await findActiveActionOrder(executor, gameId);
  if (!order) {
    return false;
  }
  if (!slotsOf(order.snapshot).some((slot) => slot.actorId === actorId)) {
    return false;
  }
  const actor = await readActorForLedger(executor, actorId);
  if (actor === undefined) {
    return false;
  }
  await appendActionOrderTurn(executor, order.id, {
    kind: options.kind ?? "actor",
    subjectId: actorId,
    subjectName: actor.name,
    stageId: options.stage?.id ?? actor.stageId,
    clock: await readGameClock(executor, gameId),
  });
  return true;
}

/**
 * 空回合的唯一落账点：时间前进一格，再记一笔 `pass`。
 *
 * 两件事一起做，因为它们描述同一个事实「这一回合过去了」；没有进行中的顺位时只推进时间。
 */
export async function recordPassTurn(
  db: Database,
  gameId: string,
  actorId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await advanceGameClock(tx, gameId);
    return recordActorTurn(tx, gameId, actorId, { kind: "pass" });
  });
}

/**
 * 舞台回合落账后记一笔：这一遍，这个舞台推过了。
 *
 * 舞台没有名次，也不占执行次序；它记的是「这一回合发生过」，与舞台落账在同一个事务里。
 */
export async function recordStageTurn(
  executor: Executor,
  gameId: string,
  stage: { id: string; name: string },
): Promise<void> {
  const order = await findActiveActionOrder(executor, gameId);
  if (!order) {
    return;
  }
  await appendActionOrderTurn(executor, order.id, {
    kind: "stage",
    subjectId: stage.id,
    subjectName: stage.name,
    stageId: stage.id,
    clock: await readGameClock(executor, gameId),
  });
}

/**
 * world 落账 = 这一遍的最后一格：记一笔，然后给顺位收尾。
 *
 * 收尾之后一局里不再有进行中的顺位，下一遍由客户端重开一条。占位回合与真实 world
 * 仲裁都走这里，所以「world 收过没有」不需要另存一个状态。
 */
export async function recordWorldTurn(
  executor: Executor,
  gameId: string,
  worldName: string,
): Promise<void> {
  const order = await findActiveActionOrder(executor, gameId);
  if (!order) {
    return;
  }
  await appendActionOrderTurn(executor, order.id, {
    kind: "world",
    subjectId: "world",
    subjectName: worldName,
    clock: await readGameClock(executor, gameId),
  });
  await markActionOrderCompleted(executor, order.id);
}
