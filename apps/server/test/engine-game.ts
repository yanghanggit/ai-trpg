import { eq } from "drizzle-orm";
import type { Database } from "../src/db/pool";
import { actorControls } from "../src/db/schema";
import { type CreateGameInput, createGame } from "../src/game";

/**
 * 无人局：建局后清掉玩家端的绑定，引擎替所有人跑循环。
 *
 * 绑定不会自动放开，所以跑引擎循环的用例要显式清。
 */
export async function createGameWithoutSeat(db: Database, input: CreateGameInput) {
  const created = await createGame(db, input);
  await db.delete(actorControls).where(eq(actorControls.gameId, created.game.id));
  return created;
}
