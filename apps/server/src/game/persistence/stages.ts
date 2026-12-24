import { and, eq } from "drizzle-orm";
import { stages } from "../../db/schema";
import type { Executor, StageRow } from "./rows";

/** 读一个舞台，并限定在该 world 内。 */
export async function loadStageInWorld(
  executor: Executor,
  stageId: string,
  worldId: string,
): Promise<StageRow | undefined> {
  const [stage] = await executor
    .select()
    .from(stages)
    .where(and(eq(stages.id, stageId), eq(stages.worldId, worldId)))
    .limit(1);
  return stage;
}

/** 按 id 读舞台；stageId 唯一，不需要 world 限定。 */
export async function loadStageById(
  executor: Executor,
  stageId: string,
): Promise<StageRow | undefined> {
  const [stage] = await executor.select().from(stages).where(eq(stages.id, stageId)).limit(1);
  return stage;
}

/** 读一个 world 的全部舞台。 */
export async function listStagesOfWorld(executor: Executor, worldId: string): Promise<StageRow[]> {
  return executor.select().from(stages).where(eq(stages.worldId, worldId));
}

/** 写入完整的锚点列表；增删改由 stage 回合校验后整体覆盖。 */
export async function setStageAnchors(
  executor: Executor,
  stageId: string,
  anchors: readonly {
    id: string;
    seq: number;
    key: string;
    name: string;
    description?: string;
  }[],
): Promise<void> {
  await executor
    .update(stages)
    .set({
      anchors: anchors.map((anchor) => ({
        id: anchor.id,
        seq: anchor.seq,
        key: anchor.key,
        name: anchor.name,
        ...(anchor.description === undefined ? {} : { description: anchor.description }),
      })),
    })
    .where(eq(stages.id, stageId));
}

/** 舞台的写操作；stage 回合只调用这里，不直接拼 SQL。 */
export async function setStageEnvironment(
  executor: Executor,
  stageId: string,
  environment: string,
): Promise<void> {
  await executor.update(stages).set({ environment }).where(eq(stages.id, stageId));
}
