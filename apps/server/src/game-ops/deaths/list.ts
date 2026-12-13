import type { Database } from "../../db/pool";
import { getGameStateSlice, listDeathTasks } from "../../game";

/** 控制面读死亡任务：不参与编排，只给控制台看收尾进度。 */
export async function listDeathTasksOp(
  db: Database,
  gameRef: string,
): Promise<{ deaths: Awaited<ReturnType<typeof listDeathTasks>> }> {
  const state = await getGameStateSlice(db, gameRef);
  return { deaths: await listDeathTasks(db, state.game.id) };
}
