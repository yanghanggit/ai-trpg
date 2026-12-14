import type { Database } from "../../db/pool";
import { getGameStateSlice, listCorpseTasks } from "../../game";

/** 控制面读尸体任务：不参与编排，只给控制台看收尾进度。 */
export async function listCorpseTasksOp(
  db: Database,
  gameRef: string,
): Promise<{ deaths: Awaited<ReturnType<typeof listCorpseTasks>> }> {
  const state = await getGameStateSlice(db, gameRef);
  return { deaths: await listCorpseTasks(db, state.game.id) };
}
