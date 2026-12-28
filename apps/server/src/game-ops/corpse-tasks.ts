import type { Database } from "../db/pool";
import type { CorpseTaskState } from "../game/kernel/corpse-task";
import { listCorpseTasks } from "../game/persistence/corpse-tasks";
import { getGameMeta } from "../game/persistence/games";

/** 控制面读尸体任务：不参与编排，只给控制台看收尾进度。 */
export async function listCorpseTasksOp(
  db: Database,
  gameRef: string,
): Promise<{ corpseTasks: CorpseTaskState[] }> {
  const game = await getGameMeta(db, gameRef);
  return { corpseTasks: await listCorpseTasks(db, game.id) };
}
