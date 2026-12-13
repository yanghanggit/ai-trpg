import type { Database } from "../../../db/pool";
import { listDeathsToSettle, type PendingDeath } from "../../persistence/deaths";

/** 本局待处理的死亡：hp 归零、还没宣布过的 actor。只读，复活清理归编排层。 */
export async function pendingDeaths(db: Database, gameId: string): Promise<PendingDeath[]> {
  return listDeathsToSettle(db, gameId);
}
