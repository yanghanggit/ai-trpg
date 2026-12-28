import type { SignatureSeq } from "../kernel/addressing/refs";
import {
  listStageActorRefs,
  loadStageVisibility,
  resolveVisibleActorIn,
  type StageVisibility,
} from "../lookup";
import type { ActorRow, Executor } from "../persistence/rows";

export type StageActorRef = { id: string; name: string };

/** 一次落账事务内的舞台只读缓存；同一 executor 上顺序读取，按舞台 id 复用。 */
export type StageContextCache = {
  visibility(stageId: string): Promise<StageVisibility>;
  actorRefs(stageId: string): Promise<StageActorRef[]>;
  visible(stageId: string, signatureSeq: SignatureSeq): Promise<ActorRow>;
};

export function createStageContextCache(
  executor: Executor,
  gameId: string,
  observerId: string,
): StageContextCache {
  const visibilities = new Map<string, StageVisibility>();
  const actorRefsByStage = new Map<string, StageActorRef[]>();

  const visibility = async (stageId: string): Promise<StageVisibility> => {
    const hit = visibilities.get(stageId);
    if (hit) {
      return hit;
    }
    const loaded = await loadStageVisibility(executor, gameId, observerId, stageId);
    visibilities.set(stageId, loaded);
    return loaded;
  };

  return {
    visibility,
    async actorRefs(stageId) {
      const hit = actorRefsByStage.get(stageId);
      if (hit) {
        return hit;
      }
      const loaded = await listStageActorRefs(executor, stageId);
      actorRefsByStage.set(stageId, loaded);
      return loaded;
    },
    async visible(stageId, signatureSeq) {
      const data = await visibility(stageId);
      return resolveVisibleActorIn({ observerId, stageId, signatureSeq }, data);
    },
  };
}
