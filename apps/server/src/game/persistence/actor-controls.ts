import { and, asc, eq, ne } from "drizzle-orm";
import type { Database } from "../../db/pool";
import { actorControls } from "../../db/schema";
import { GameError } from "../errors";
import { resolveActorByNameInWorld } from "./actors";
import { getGameMeta } from "./games";
import type { Executor } from "./rows";

/**
 * 角色控制绑定（`actor_controls`）的具名读写：谁替这个 actor 提交回合；无绑定即 agent 控制。
 *
 * 绑定不改 actor 本体；建局时已写好一行，移动它只属于开发调试。
 * 一个玩家在一局里只绑一位：唯一索引守着，绑新的会先放开旧的。
 *
 * 写侧面对外部入口（CLI / web 只给 slug 与名字），自己解析 id；读侧手上已是 id。
 */

export type ActorControlRow = typeof actorControls.$inferSelect;

/** 这一局的角色控制绑定，按写入顺序。 */
export async function listActorControls(
  executor: Pick<Database, "select">,
  gameId: string,
): Promise<
  {
    actorId: string;
    createdAt: Date;
    updatedAt: Date;
  }[]
> {
  return executor
    .select({
      actorId: actorControls.actorId,
      createdAt: actorControls.createdAt,
      updatedAt: actorControls.updatedAt,
    })
    .from(actorControls)
    .where(eq(actorControls.gameId, gameId))
    .orderBy(asc(actorControls.createdAt), asc(actorControls.actorId));
}

/** 外部入口的定位：一局 + 一个 actor，换成写入需要的三个 id。 */
async function resolveControlTarget(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<{ gameId: string; playerId: string; actor: { id: string; name: string } }> {
  // 接管只需要几个 id；不要为此装配整个世界与事件流。
  const game = await getGameMeta(db, gameRef);
  const { actor } = await resolveActorByNameInWorld(db, game.worldId, actorRef);
  return { gameId: game.id, playerId: game.playerId, actor };
}

/** 把玩家端绑定到 actor 上：多带一个名字只为写失败时能说清是谁。 */
export async function bindActorControl(
  db: Executor,
  input: { gameId: string; playerId: string; actorId: string; name: string },
): Promise<ActorControlRow> {
  // 绑定即转移：先放开旧绑定再 upsert，顺序不能反（唯一索引要求旧的先不在）。
  await releaseOtherActorControls(db, input);
  const [control] = await db
    .insert(actorControls)
    .values({
      actorId: input.actorId,
      gameId: input.gameId,
      playerId: input.playerId,
    })
    .onConflictDoUpdate({
      target: actorControls.actorId,
      set: {
        gameId: input.gameId,
        playerId: input.playerId,
        updatedAt: new Date(),
      },
    })
    .returning();

  if (!control) {
    throw new GameError("invalid_state", `绑定到 actor 失败: ${input.name}`);
  }
  return control;
}

/** 重复绑定是幂等 upsert；绑新的会放开这个玩家在这一局的旧绑定。 */
export async function takeActorControl(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<ActorControlRow> {
  const { gameId, playerId, actor } = await resolveControlTarget(db, gameRef, actorRef);
  // 两步在一个事务里：失败不留「没有绑定」的中间态。
  return db.transaction(async (tx) =>
    bindActorControl(tx, { gameId, playerId, actorId: actor.id, name: actor.name }),
  );
}

/** 同一个玩家在这一局的其它绑定；只动玩家控制行。 */
async function releaseOtherActorControls(
  db: Executor,
  input: { gameId: string; playerId: string; actorId: string },
): Promise<void> {
  await db
    .delete(actorControls)
    .where(
      and(
        eq(actorControls.gameId, input.gameId),
        eq(actorControls.playerId, input.playerId),
        ne(actorControls.actorId, input.actorId),
      ),
    );
}

/** 释放接管：删掉绑定即回到 agent 控制，下一次回合由 actor 自己决定。 */
export async function releaseActorControl(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<void> {
  const { actor } = await resolveControlTarget(db, gameRef, actorRef);
  await db.delete(actorControls).where(eq(actorControls.actorId, actor.id));
}

/** 这个 actor 的回合是否该由玩家决定。 */
export async function isPlayerControlled(
  db: Pick<Database, "select">,
  gameId: string,
  actorId: string,
): Promise<boolean> {
  const [control] = await db
    .select()
    .from(actorControls)
    .where(and(eq(actorControls.gameId, gameId), eq(actorControls.actorId, actorId)))
    .limit(1);
  return control !== undefined;
}

/** 一局里全部由玩家决定的 actor；推进回合时用来跳过它们的 agent 回合。 */
export async function listPlayerControlledActorIds(
  db: Pick<Database, "select">,
  gameId: string,
): Promise<string[]> {
  const rows = await db
    .select({ actorId: actorControls.actorId })
    .from(actorControls)
    .where(eq(actorControls.gameId, gameId));
  return rows.map((row) => row.actorId);
}
