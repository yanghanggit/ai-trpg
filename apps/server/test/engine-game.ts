import { eq } from "drizzle-orm";
import type { Database } from "../src/db/pool";
import { actorControls } from "../src/db/schema";
import { createGame } from "../src/game/create-game";
import type { CreateGameInput } from "../src/game/create-game/types";

/** 全 agent 控制的局：建局后清掉角色控制绑定（绑定不会自动放开）。 */
export async function createGameWithoutActorControls(db: Database, input: CreateGameInput) {
  const created = await createGame(db, input);
  await db.delete(actorControls).where(eq(actorControls.gameId, created.game.id));
  return created;
}
