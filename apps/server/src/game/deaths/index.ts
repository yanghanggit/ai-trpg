import type { Database } from "../../db/pool";
import type { TraceContext } from "../../debug/trace";
import { GameError } from "../errors";
import { mentionOf } from "../kernel/addressing/projection";
import { renderAction } from "../kernel/observation-text/action";
import { DEATH_SENTENCE } from "../kernel/observation-text/death";
import { withAppearances } from "../kernel/observation-text/text";
import { appendWorldEvent } from "../memory/world-channel";
import { appendCustomStageObservation } from "../observations/broadcast";
import { appendSelfObservation, appendStageMemory } from "../observations/direct";
import { isPlayerControlled } from "../persistence/actor-controls";
import { setActorConcealed } from "../persistence/actors";
import { claimDeath, type PendingDeath } from "../persistence/death-declarations";
import { appendPublicMessage } from "../persistence/game-messages";
import { bumpGameVersion } from "../persistence/games";
import { moveNonEquipmentItemsToDropBag } from "../persistence/items";
import { loadWorldByGame } from "../persistence/worlds";

/**
 * 死亡宣布：一个事务里认领死者、广播倒下、写舞台事件与死者自己的记忆。
 *
 * 认领（`claimDeath`）是并发下的唯一裁决点：输了就说明别人已经宣布或死者刚复活，
 * 直接返回 false，不重复广播。
 */

/** 宣布一个 actor 死亡的结果；认领失败（别人已宣布，或死者刚复活）时 `declared` 为 false。 */
type DeclareOutcome = {
  declared: boolean;
  /** 玩家控制的角色死亡没能通知 world 的原因；宣布本身仍然成立。 */
  worldNoticeFailure?: string;
};

type DeclareOptions = {
  /** 所属回合的轨迹；宣布写进记忆的观察也记在它上面。 */
  trace?: TraceContext;
};

export async function declareDeath(
  db: Database,
  gameId: string,
  actor: PendingDeath,
  options: DeclareOptions = {},
): Promise<DeclareOutcome> {
  const { trace } = options;
  const content = `${actor.name}${DEATH_SENTENCE}`;
  const now = new Date();
  const outcome = await db.transaction(async (tx) => {
    if (!(await claimDeath(tx, actor.id, now))) {
      return null;
    }
    // 装备类留在原背包；其余大类转入掉落背包，与死亡宣布同事务完成。
    await moveNonEquipmentItemsToDropBag(tx, actor.id);
    // 死亡是终点：隐匿者倒下后必须能被发现与搜刮，尸体不再继承隐匿。
    await setActorConcealed(tx, actor.id, false, now);
    await appendPublicMessage(tx, gameId, null, {
      kind: "death",
      stageId: actor.stageId,
      targetActorId: actor.id,
      content,
    });
    await appendStageMemory(
      tx,
      gameId,
      actor.stageId,
      `# 生命事件\n${actor.name}的生命归零。`,
      { eventKind: "death", targetActorId: actor.id },
      trace,
    );
    await appendCustomStageObservation(
      tx,
      gameId,
      actor.stageId,
      actor.id,
      (_observerId, address) =>
        renderAction(
          withAppearances(`# 舞台动态\n${mentionOf(address(actor.id))}${DEATH_SENTENCE}`, [
            address(actor.id),
          ]),
          actor.stageId,
        ),
      trace,
    );
    // 死者自己也留一条：复活类扩展需要知道「我死过」。
    await appendSelfObservation(
      tx,
      gameId,
      actor.stageId,
      actor.id,
      "# 你的生命归零\n你已经死亡。",
      {},
      trace,
    );
    await bumpGameVersion(tx, gameId, now);
    return { playerControlled: await isPlayerControlled(tx, gameId, actor.id) };
  });
  if (outcome === null) {
    return { declared: false };
  }
  if (!outcome.playerControlled) {
    return { declared: true };
  }
  const failure = await notifyWorldOfPlayerControlledDeath(db, gameId, actor, trace);
  return { declared: true, ...(failure === undefined ? {} : { worldNoticeFailure: failure }) };
}

/**
 * 把「玩家控制的角色死亡」告诉 world：world 下一回合看到这条事实，自己决定怎么收尾。
 * 这一步在认领事务之外，失败只回原因——通知丢了不等于死亡没发生。
 */
async function notifyWorldOfPlayerControlledDeath(
  db: Database,
  gameId: string,
  actor: PendingDeath,
  trace?: TraceContext,
): Promise<string | undefined> {
  try {
    const world = await loadWorldByGame(db, gameId);
    if (!world) {
      throw new GameError("not_found", `游戏缺少 world: ${gameId}`);
    }
    await appendWorldEvent(
      db,
      gameId,
      world.id,
      {
        content: `# 玩家控制的角色死亡\n${actor.name}倒下了，生命归零。`,
        stageId: actor.stageId,
        actorId: actor.id,
      },
      trace,
    );
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
