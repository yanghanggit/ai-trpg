import type { Database } from "../../db/pool";
import { GameError } from "../errors";
import { advanceTurnClock, lockGameRow, readTurnClock } from "../persistence/games";
import {
  appendRoundTurn,
  findActiveRound,
  listRoundTurns,
  readActorForLedger,
} from "../persistence/rounds";
import type { Executor } from "../persistence/rows";
import { completeActiveRound } from "./close";
import { foldTurns, slotsOf } from "./snapshot";

/**
 * 账的写口：行动轮不存进度，每落账一个回合就往账上追一行。
 *
 * `recordActorTurn` 对没有行动轮或不在回合顺位的人静默（账是记录，不反过来影响回合）；
 * 对外空回合 `recordEmptyTurnInRound` 则先校验行动轮与槽位。
 */

/**
 * 记一个角色回合：这个人走过了（有行动落账，或调用方明示空回合）。
 *
 * **有行动的回合在落账的同一次提交里调它**（`applyActorPlan`），所以「世界变了」与
 * 「这一格勾掉了」不会只成立一半；空回合则由 `recordEmptyTurnInRound` 自己开一次提交。
 *
 * 回合顺位不可变，所以不在快照上的人不记——账上每一条角色行都应当能对上快照里的一个槽位，
 * 否则「谁还没走过」的折法会被一条永远对不上的行污染。
 */
export async function recordActorTurn(
  executor: Executor,
  gameId: string,
  actorId: string,
  options: {
    kind?: "actor" | "empty";
    /**
     * 动手时所在的舞台。move 在回合里当场落账，落账后再读就是「到达地」了，
     * 而这一行记的是「事发地」——舞台回合推的也是同一处，两者才对得上。
     */
    stage?: { id: string; name: string };
    /** 已读到的 actor；省略则回库读。 */
    actor?: { name: string; stageId: string | null };
    /** 本回合的回合时刻；省略则回库读时钟。 */
    turnClock?: number;
  } = {},
): Promise<boolean> {
  const round = await findActiveRound(executor, gameId);
  if (!round) {
    return false;
  }
  if (!slotsOf(round.snapshot).some((slot) => slot.actorId === actorId)) {
    return false;
  }
  const actor = options.actor ?? (await readActorForLedger(executor, actorId));
  if (actor === undefined) {
    return false;
  }
  await appendRoundTurn(executor, round.id, {
    kind: options.kind ?? "actor",
    subjectId: actorId,
    subjectName: actor.name,
    stageId: options.stage?.id ?? actor.stageId,
    turnClock: options.turnClock ?? (await readTurnClock(executor, gameId)),
  });
  return true;
}

/**
 * 内部/测试用：没有进行中的行动轮时也推进时间。
 * 对外空回合走 `recordEmptyTurnInRound`，先校验行动轮与槽位。
 */
export async function recordEmptyTurn(
  db: Database,
  gameId: string,
  actorId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await advanceTurnClock(tx, gameId);
    return recordActorTurn(tx, gameId, actorId, { kind: "empty" });
  });
}

/** 对外空回合的落账点：在同一事务里校验行动轮与槽位、推进回合时刻、记一笔 `empty`；重复调用直接拒绝。 */
export async function recordEmptyTurnInRound(
  db: Database,
  gameId: string,
  actor: { id: string; name: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const game = await lockGameRow(tx, gameId);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${gameId}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束: ${game.status}`);
    }
    const round = await findActiveRound(tx, gameId);
    if (!round) {
      throw new GameError("invalid_state", "没有进行中的行动轮，不能记空回合");
    }
    if (!slotsOf(round.snapshot).some((slot) => slot.actorId === actor.id)) {
      throw new GameError("invalid_action", `actor 不在当前行动轮里: ${actor.name}`);
    }
    if (foldTurns(await listRoundTurns(tx, round.id)).acted.has(actor.id)) {
      throw new GameError("invalid_state", `actor 已经走过当前回合顺位: ${actor.name}`);
    }
    await advanceTurnClock(tx, gameId);
    return recordActorTurn(tx, gameId, actor.id, { kind: "empty" });
  });
}

/**
 * 舞台回合落账后记一笔：这一轮，这个舞台推过了。
 *
 * 舞台没有名次，也不占执行次序；它记的是「这一回合发生过」，与舞台落账在同一个事务里。
 */
export async function recordStageTurn(
  executor: Executor,
  gameId: string,
  stage: { id: string; name: string },
): Promise<void> {
  const round = await findActiveRound(executor, gameId);
  if (!round) {
    return;
  }
  await appendRoundTurn(executor, round.id, {
    kind: "stage",
    subjectId: stage.id,
    subjectName: stage.name,
    stageId: stage.id,
    turnClock: await readTurnClock(executor, gameId),
  });
}

/**
 * world 落账 = 这一轮的最后一格：记一笔，然后收轮。
 *
 * 收轮之后一局里不再有进行中的行动轮，下一轮由客户端重开。占位回合与真实 world
 * 仲裁都走这里，所以「world 收过没有」不需要另存一个状态。
 */
export async function recordWorldTurn(
  executor: Executor,
  gameId: string,
  worldName: string,
): Promise<void> {
  const round = await findActiveRound(executor, gameId);
  if (!round) {
    return;
  }
  await appendRoundTurn(executor, round.id, {
    kind: "world",
    subjectId: "world",
    subjectName: worldName,
    turnClock: await readTurnClock(executor, gameId),
  });
  await completeActiveRound(executor, gameId, round.id);
}
