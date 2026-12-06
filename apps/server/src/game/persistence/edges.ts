import { and, eq, inArray, or } from "drizzle-orm";
import { stagePassages, stages } from "../../db/schema";
import { connectionsFromPassages } from "../kernel/passages";
import type { StagePassageState, TraversalState } from "../kernel/types";
import type { Executor } from "./rows";

type PassageRow = typeof stagePassages.$inferSelect;

function toState(row: PassageRow): StagePassageState {
  return {
    id: row.id,
    fromStageId: row.fromStageId,
    toStageId: row.toStageId,
    fromAnchorKey: row.fromAnchorKey,
    toAnchorKey: row.toAnchorKey,
    forward: row.forward,
    backward: row.backward,
  };
}

/** 按两端查通道，顺序不限。 */
async function findPassage(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<PassageRow | undefined> {
  const [row] = await executor
    .select()
    .from(stagePassages)
    .where(
      and(
        eq(stagePassages.worldId, worldId),
        or(
          and(eq(stagePassages.fromStageId, fromStageId), eq(stagePassages.toStageId, toStageId)),
          and(eq(stagePassages.fromStageId, toStageId), eq(stagePassages.toStageId, fromStageId)),
        ),
      ),
    )
    .limit(1);
  return row;
}

function directionOf(passage: PassageRow, fromStageId: string): TraversalState | undefined {
  if (passage.fromStageId === fromStageId) {
    return passage.forward;
  }
  if (passage.toStageId === fromStageId) {
    return passage.backward;
  }
  return undefined;
}

/** 打开 fromStageId → toStageId 方向；只改这一侧，返回本侧通道口。 */
export async function openPassage(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<{ anchorKey: string } | undefined> {
  const passage = await findPassage(executor, worldId, fromStageId, toStageId);
  if (!passage) {
    return undefined;
  }
  const forward = passage.fromStageId === fromStageId;
  const state = forward ? passage.forward : passage.backward;
  if (state !== "sealed") {
    return undefined;
  }
  await executor
    .update(stagePassages)
    .set(forward ? { forward: "open" } : { backward: "open" })
    .where(eq(stagePassages.id, passage.id));
  return { anchorKey: forward ? passage.fromAnchorKey : passage.toAnchorKey };
}

/** 判断一个方向是否仍处于封闭状态；通道或方向不存在时返回 false。 */
export async function isPassageSealed(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<boolean> {
  const passage = await findPassage(executor, worldId, fromStageId, toStageId);
  return passage !== undefined && directionOf(passage, fromStageId) === "sealed";
}

/** 判断一个方向是否可通行；通道或方向不存在时返回 false。 */
export async function isPassageOpen(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<boolean> {
  const passage = await findPassage(executor, worldId, fromStageId, toStageId);
  return passage !== undefined && directionOf(passage, fromStageId) === "open";
}

/** 从舞台可见的相邻舞台名：通道任一方向开放即可见；可见不等于可走。 */
export async function listOpenNeighborStageNames(
  executor: Executor,
  worldId: string,
  stageId: string,
): Promise<string[]> {
  const rows = await executor
    .select({
      fromStageId: stagePassages.fromStageId,
      toStageId: stagePassages.toStageId,
      forward: stagePassages.forward,
      backward: stagePassages.backward,
    })
    .from(stagePassages)
    .where(
      and(
        eq(stagePassages.worldId, worldId),
        or(eq(stagePassages.fromStageId, stageId), eq(stagePassages.toStageId, stageId)),
      ),
    );
  const neighborIds = [
    ...new Set(
      rows.flatMap((row) => {
        if (row.forward !== "open" && row.backward !== "open") {
          return [];
        }
        return [row.fromStageId === stageId ? row.toStageId : row.fromStageId];
      }),
    ),
  ];
  if (neighborIds.length === 0) {
    return [];
  }
  const neighbors = await executor
    .select({ name: stages.name })
    .from(stages)
    .where(inArray(stages.id, neighborIds));
  return neighbors.map((neighbor) => neighbor.name);
}

/** 本舞台参与的通道口 key；这些锚点不能被移除。 */
export async function listIncidentPassageAnchorKeys(
  executor: Executor,
  worldId: string,
  stageId: string,
): Promise<Set<string>> {
  const rows = await executor
    .select({
      fromStageId: stagePassages.fromStageId,
      toStageId: stagePassages.toStageId,
      fromAnchorKey: stagePassages.fromAnchorKey,
      toAnchorKey: stagePassages.toAnchorKey,
    })
    .from(stagePassages)
    .where(
      and(
        eq(stagePassages.worldId, worldId),
        or(eq(stagePassages.fromStageId, stageId), eq(stagePassages.toStageId, stageId)),
      ),
    );
  return new Set(
    rows.flatMap((row) => [
      ...(row.fromStageId === stageId ? [row.fromAnchorKey] : []),
      ...(row.toStageId === stageId ? [row.toAnchorKey] : []),
    ]),
  );
}

/** 本 world 的全部通道。 */
export async function listPassagesOfWorld(
  executor: Executor,
  worldId: string,
): Promise<StagePassageState[]> {
  const rows = await executor
    .select()
    .from(stagePassages)
    .where(eq(stagePassages.worldId, worldId))
    .orderBy(stagePassages.createdAt);
  return rows.map(toState);
}

/** 本 world 的有向边，供路线回忆。 */
export async function listConnectionsOfWorld(
  executor: Executor,
  worldId: string,
): Promise<{ fromStageId: string; toStageId: string; passage: "open" | "sealed" }[]> {
  const passages = await listPassagesOfWorld(executor, worldId);
  return connectionsFromPassages(passages).map((connection) => ({
    fromStageId: connection.fromStageId,
    toStageId: connection.toStageId,
    passage: connection.passage,
  }));
}
