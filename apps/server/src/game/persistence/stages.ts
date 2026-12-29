import { and, eq, type SQL } from "drizzle-orm";
import { stages } from "../../db/schema";
import type { Executor, StageRow } from "./rows";

async function loadStageInWorldWhere(
  executor: Executor,
  worldId: string,
  condition: SQL,
): Promise<StageRow | undefined> {
  const [stage] = await executor
    .select()
    .from(stages)
    .where(and(eq(stages.worldId, worldId), condition))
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

/** 在 world 内按舞台 id 读。 */
export async function loadStageInWorldById(
  executor: Executor,
  worldId: string,
  stageId: string,
): Promise<StageRow | undefined> {
  return loadStageInWorldWhere(executor, worldId, eq(stages.id, stageId));
}

/** 在 world 内按内容 key 读舞台。 */
export async function loadStageInWorldByKey(
  executor: Executor,
  worldId: string,
  key: string,
): Promise<StageRow | undefined> {
  return loadStageInWorldWhere(executor, worldId, eq(stages.key, key));
}

/** 在 world 内按舞台序号读。 */
export async function loadStageInWorldBySeq(
  executor: Executor,
  worldId: string,
  seq: number,
): Promise<StageRow | undefined> {
  return loadStageInWorldWhere(executor, worldId, eq(stages.seq, seq));
}

/** 在 world 内按舞台名读。 */
export async function loadStageInWorldByName(
  executor: Executor,
  worldId: string,
  name: string,
): Promise<StageRow | undefined> {
  return loadStageInWorldWhere(executor, worldId, eq(stages.name, name));
}

/** 读一个 world 的全部舞台。 */
export async function listStagesOfWorld(executor: Executor, worldId: string): Promise<StageRow[]> {
  return executor.select().from(stages).where(eq(stages.worldId, worldId));
}

/** 写入完整的通路列表；运行时只改名字与现状，拓扑与布景不动。 */
export async function setStageGates(
  executor: Executor,
  stageId: string,
  gates: readonly {
    id: string;
    seq: number;
    key: string;
    name: string;
    situation?: string;
  }[],
): Promise<void> {
  await executor
    .update(stages)
    .set({
      gates: gates.map((gate) => ({
        id: gate.id,
        seq: gate.seq,
        key: gate.key,
        name: gate.name,
        ...(gate.situation === undefined ? {} : { situation: gate.situation }),
      })),
    })
    .where(eq(stages.id, stageId));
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
    look: string;
    situation?: string;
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
        look: anchor.look,
        ...(anchor.situation === undefined ? {} : { situation: anchor.situation }),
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
